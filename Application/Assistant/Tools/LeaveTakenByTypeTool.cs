using System.Text.Json;
using Application.AnnualLeaves.Commands;
using Application.Assistant.Claude;
using Application.Core;
using Domain;
using Domain.Interfaces;
using Domain.Services;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Assistant.Tools;

/// <summary>
/// Approved leave days by leave type for a leave year, for the caller's departments, one
/// department or one person. A leave spanning a year end is split across the two leave years.
/// Claude-mode only; types and day counts only.
/// </summary>
public sealed class LeaveTakenByTypeTool(AppDbContext context, ISender sender) : IAssistantTool
{
    public const string ToolName = "leave_taken_by_type";

    private const string Schema = """
        {"type":"object","properties":{
        "year":{"type":"integer","description":"The leave year, named by the calendar year it starts in (optional, default the current leave year, which starts in the configured leave-year start month)"},
        "department":{"type":"string","description":"Only this department (optional)"},
        "person":{"type":"string","description":"Only this person (optional)"}
        }}
        """;

    public IReadOnlyList<AssistantRole> Roles => AssistantRoleSets.HrAndManager;

    public ModelTool Definition { get; } = new(
        ToolName,
        "Approved leave days grouped by leave type for a leave year (default the current leave year, which starts in the configured start month), for the caller's departments, optionally one department or one person. Only approved leave counts; pending, rejected and cancelled do not. A leave spanning two leave years is split, each year getting the working days inside it; public holidays are not counted.",
        Schema);

    private static string Plural(decimal d) => $"{ToolSupport.Days(d)} day{(d == 1 ? "" : "s")}";

    public async Task<AssistantAnswer> RunAsync(AssistantCaller caller, JsonElement arguments, CancellationToken ct)
    {
        if (!ToolSupport.TryReadInt(arguments, "year", out var yearArg)) return ToolSupport.MustBeNumber(ToolName, "year");
        if (!ToolSupport.TryReadString(arguments, "department", out var department)) return ToolSupport.MustBeText(ToolName, "department");
        if (!ToolSupport.TryReadString(arguments, "person", out var person)) return ToolSupport.MustBeText(ToolName, "person");
        if (yearArg is not null && (yearArg < 2000 || yearArg > 2100))
            return ToolSupport.Answer(ToolName, "Please give a year between 2000 and 2100.");

        var scope = await ManagerAccessScopeResolver.ResolveAsync(context, caller.UserId, ct);
        var departments = scope.ManagedDepartmentIds;

        var personNotFound = person is null ? null : ToolSupport.Answer(ToolName, ToolSupport.PersonNotFound(person));
        var departmentNotFound = department is null ? null
            : ToolSupport.Answer(ToolName, $"I couldn't find a department called {department} in your departments.");
        if (departments.Count == 0)
            return personNotFound ?? departmentNotFound
                   ?? ToolSupport.Answer(ToolName, "No leave has been taken in your departments.");

        int? onlyDepartment = null;
        if (department is not null)
        {
            var wanted = IntentMatcher.Normalise(department);
            var candidates = await context.Departments.AsNoTracking()
                .Where(d => departments.Contains(d.Id))
                .Select(d => new { d.Id, d.Name, d.Code })
                .ToListAsync(ct);
            var found = candidates.Where(d => IntentMatcher.Normalise(d.Name) == wanted
                                              || IntentMatcher.Normalise(d.Code) == wanted).ToList();
            if (found.Count == 0)
                found = candidates.Where(d => wanted.Length > 0 && IntentMatcher.Normalise(d.Name).Contains(wanted)).ToList();
            if (found.Count == 0) return departmentNotFound!;
            if (found.Count > 1)
                return new AssistantAnswer(ToolName, $"More than one department matches {department} — which one?",
                    found.OrderBy(d => d.Name, StringComparer.CurrentCulture).Select(d => new AssistantItem(d.Name, null, null)).ToList(), []);
            onlyDepartment = found[0].Id;
        }

        string? onlyUserId = null;
        string? personName = null;
        if (person is not null)
        {
            var matches = await ToolSupport.FindPeopleAsync(sender, caller, departments, person, ct, includeCaller: true);
            if (matches.Count == 0) return personNotFound!;
            if (matches.Count > 1) return ToolSupport.WhichPerson(ToolName, person, matches);
            onlyUserId = matches[0].UserId;
            personName = matches[0].DisplayName;
        }

        var startMonth = await LeaveYearQueries.GetLeaveYearStartMonthAsync(context, ct);
        var settings = await context.AppSettings.AsNoTracking().FirstOrDefaultAsync(ct);
        var nowLocal = Application.Settings.Support.WorkingWeek.TodayLocal(settings, caller.NowUtc).ToDateTime(TimeOnly.MinValue);
        var key = yearArg ?? LeaveCalculationService.GetLeaveYearKey(nowLocal, startMonth);
        var (start, end) = LeaveCalculationService.GetLeaveYearBounds(key, startMonth);
        var endExclusive = end.Date.AddDays(1);

        var holidays = await LeaveYearQueries.GetHolidaySetAsync(context, start, end, ct);

        // Reach is the people whose profile sits in a department the caller reaches (or the one
        // asked for) - never a leave's own department column, so an administrator's department-less
        // leave belongs to nobody in scope.
        var reachedDepartments = onlyDepartment is null ? departments : new List<int> { onlyDepartment.Value };
        var userIds = await context.EmployeeProfiles.AsNoTracking()
            .Where(ep => ep.DepartmentId != null && reachedDepartments.Contains(ep.DepartmentId.Value))
            .Select(ep => ep.UserId)
            .ToListAsync(ct);

        var raw = await context.AnnualLeaves
            .AsNoTracking()
            .Where(l => l.Status == AnnualLeaveStatus.Approved)
            .Where(l => l.StartDate < endExclusive && l.EndDate >= start)
            .Where(l => onlyUserId != null ? l.EmployeeId == onlyUserId : userIds.Contains(l.EmployeeId))
            // A Manager's reach is the leave's own department as well (as on Team Leave and
            // person_leave_history): department-less and other-department leave of someone in
            // reach is not theirs. HR's reach is unchanged.
            .Where(l => caller.IsHr || (l.DepartmentId != null && reachedDepartments.Contains(l.DepartmentId.Value)))
            .Select(l => new { Type = l.LeaveType != null ? l.LeaveType.Name : null, l.StartDate, l.EndDate, l.Duration })
            .ToListAsync(ct);

        // Days charged inside this leave year only, holidays excluded, as the balance code charges them.
        var rows = raw
            .Select(l => new
            {
                l.Type,
                Days = LeaveCalculationService.CalculateChargeableDaysInLeaveYear(
                    l.StartDate, l.EndDate, l.Duration, key, startMonth, holidays),
            })
            .Where(l => l.Days > 0)
            .ToList();

        var label = startMonth == 1 ? $"{key}" : $"the leave year starting {start:MMMM yyyy}";
        var who = personName ?? (department is null ? "your departments" : department);
        if (rows.Count == 0)
            return ToolSupport.Answer(ToolName, $"No approved leave for {who} in {label}.");

        var byType = rows
            .GroupBy(r => r.Type ?? "Unspecified type")
            .Select(g => new
            {
                Type = g.Key,
                Days = g.Sum(r => r.Days),
                Count = g.Count(),
            })
            .OrderByDescending(g => g.Days).ThenBy(g => g.Type, StringComparer.CurrentCulture)
            .ToList();

        return new AssistantAnswer(ToolName,
            $"Approved leave for {who} in {label}: {Plural(byType.Sum(g => g.Days))}",
            byType.Take(ToolSupport.MaxItems).Select(g => new AssistantItem(
                g.Type, $"{Plural(g.Days)} · {g.Count} request{(g.Count == 1 ? "" : "s")}", null)).ToList(),
            []);
    }
}
