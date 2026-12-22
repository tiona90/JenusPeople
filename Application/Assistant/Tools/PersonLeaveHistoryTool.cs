using System.Globalization;
using System.Text.Json;
using Application.Assistant.Claude;
using Application.Core;
using Application.Settings.Support;
using Domain.Interfaces;
using Domain.Services;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Assistant.Tools;

/// <summary>
/// One person's leave requests for a calendar year: type, dates, days, status. Never the
/// reason, evidence, delegate or any note. Claude-mode only.
/// </summary>
public sealed class PersonLeaveHistoryTool(AppDbContext context, ISender sender) : IAssistantTool
{
    public const string ToolName = "person_leave_history";
    private const string Link = "/leave-management";

    private const string Schema = """
        {"type":"object","properties":{
        "person":{"type":"string","description":"The person's name"},
        "year":{"type":"integer","description":"Calendar year (optional, default the current year)"}
        },"required":["person"]}
        """;

    public IReadOnlyList<AssistantRole> Roles => AssistantRoleSets.HrAndManager;

    public ModelTool Definition { get; } = new(
        ToolName,
        "One person's leave requests in a calendar year (default the current year): leave type, dates, days and status. Days are the working days charged inside that year (public holidays excluded), so a leave crossing a year end shows only its part in the year. Shows every status, including pending, rejected and cancelled. Never shows reasons or notes.",
        Schema);

    public async Task<AssistantAnswer> RunAsync(AssistantCaller caller, JsonElement arguments, CancellationToken ct)
    {
        if (!ToolSupport.TryReadString(arguments, "person", out var person)) return ToolSupport.MustBeText(ToolName, "person");
        if (!ToolSupport.TryReadInt(arguments, "year", out var yearArg)) return ToolSupport.MustBeNumber(ToolName, "year");
        if (person is null) return ToolSupport.Answer(ToolName, "Whose leave? Give me a name.");
        if (yearArg is not null && (yearArg < 2000 || yearArg > 2100))
            return ToolSupport.Answer(ToolName, "Please give a year between 2000 and 2100.");

        var scope = await ManagerAccessScopeResolver.ResolveAsync(context, caller.UserId, ct);
        var departments = scope.ManagedDepartmentIds;
        var notFound = ToolSupport.Answer(ToolName, ToolSupport.PersonNotFound(person));
        if (departments.Count == 0) return notFound;

        var matches = await ToolSupport.FindPeopleAsync(sender, caller, departments, person, ct);
        if (matches.Count == 0) return notFound;
        if (matches.Count > 1) return ToolSupport.WhichPerson(ToolName, person, matches);
        var who = matches[0];

        var settings = await context.AppSettings.AsNoTracking().FirstOrDefaultAsync(ct);
        var year = yearArg ?? WorkingWeek.TodayLocal(settings, caller.NowUtc).Year;
        var from = new DateTime(year, 1, 1);
        var toExclusive = from.AddYears(1);

        var holidays = await Application.AnnualLeaves.Commands.LeaveYearQueries.GetHolidaySetAsync(context, from, toExclusive.AddDays(-1), ct);
        var rows = await context.AnnualLeaves
            .AsNoTracking()
            .Where(l => l.EmployeeId == who.UserId)
            // Department-less leave is HR's reach alone.
            .Where(l => (caller.IsHr && l.DepartmentId == null) || (l.DepartmentId != null && departments.Contains(l.DepartmentId.Value)))
            .Where(l => l.StartDate < toExclusive && l.EndDate >= from)
            .Select(l => new
            {
                Type = l.LeaveType != null ? l.LeaveType.Name : null,
                l.StartDate, l.EndDate, l.Duration, l.Status,
            })
            .ToListAsync(ct);

        if (rows.Count == 0)
            return ToolSupport.Answer(ToolName, $"{who.DisplayName} has no leave requests in {year}.");

        var items = rows.OrderBy(r => r.StartDate)
            .Select(r => new
            {
                r.Type, r.StartDate, r.EndDate, r.Status,
                Days = LeaveCalculationService.CalculateChargeableDays(
                    r.StartDate < from ? from : r.StartDate, r.EndDate >= toExclusive ? toExclusive.AddDays(-1) : r.EndDate, r.Duration, holidays),
            })
            .ToList();

        return new AssistantAnswer(ToolName,
            $"{who.DisplayName}: {items.Count} leave request{(items.Count == 1 ? "" : "s")} in {year}{ToolSupport.More(items.Count)}",
            items.Take(ToolSupport.MaxItems).Select(r => new AssistantItem(
                r.Type ?? "Leave",
                $"{Range(r.StartDate, r.EndDate)} · {ToolSupport.Days(r.Days)} day{(r.Days == 1 ? "" : "s")} · {r.Status}",
                Link)).ToList(),
            []);
    }

    private static string Range(DateTime s, DateTime e)
    {
        var inv = CultureInfo.InvariantCulture;
        return s.Date == e.Date
            ? s.ToString("d MMM yyyy", inv)
            : $"{s.ToString("d MMM yyyy", inv)} – {e.ToString("d MMM yyyy", inv)}";
    }
}
