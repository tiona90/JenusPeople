using System.Globalization;
using System.Text.Json;
using Application.Assistant.Claude;
using Application.Core;
using Application.Settings.Support;
using Application.Timesheets.Support;
using Domain;
using Domain.Interfaces;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Assistant.Tools;

/// <summary>
/// One person's timesheets, week by week: period start, status, total hours. Drafts are
/// not shown (HR sees a sheet from submission on) and entry notes never are. Claude-mode only.
/// </summary>
public sealed class PersonTimesheetsTool(AppDbContext context, ISender sender) : IAssistantTool
{
    public const string ToolName = "person_timesheets";
    private const int MaxRangeDays = 366;
    private const int DefaultWeeks = 8;
    private const string Link = "/timesheets-management";

    private const string Schema = """
        {"type":"object","properties":{
        "person":{"type":"string","description":"The person's name"},
        "from":{"type":"string","description":"Start date yyyy-MM-dd (optional, default eight weeks before the end)"},
        "to":{"type":"string","description":"End date yyyy-MM-dd, inclusive (optional, default today)"}
        },"required":["person"]}
        """;

    public IReadOnlyList<AssistantRole> Roles => AssistantRoleSets.HrAndManager;

    public ModelTool Definition { get; } = new(
        ToolName,
        "One person's submitted timesheets by week: week start, status and total hours, for a date range (default the last eight weeks). Drafts are not shown. Never shows entry notes.",
        Schema);

    public async Task<AssistantAnswer> RunAsync(AssistantCaller caller, JsonElement arguments, CancellationToken ct)
    {
        if (!ToolSupport.TryReadString(arguments, "person", out var person)) return ToolSupport.MustBeText(ToolName, "person");
        if (!ToolSupport.TryReadString(arguments, "from", out var fromText)) return InvalidRange();
        if (!ToolSupport.TryReadString(arguments, "to", out var toText)) return InvalidRange();
        if (person is null) return ToolSupport.Answer(ToolName, "Whose timesheets? Give me a name.");

        var settings = await context.AppSettings.AsNoTracking().FirstOrDefaultAsync(ct);
        var today = WorkingWeek.TodayLocal(settings, caller.NowUtc);

        DateOnly from, to;
        if (toText is null) to = today;
        else if (!ToolSupport.TryParseDate(toText, out to)) return InvalidRange();
        if (fromText is null) from = to.AddDays(-DefaultWeeks * 7);
        else if (!ToolSupport.TryParseDate(fromText, out from)) return InvalidRange();
        if (from > to || to.DayNumber - from.DayNumber + 1 > MaxRangeDays) return InvalidRange();

        var scope = await ManagerAccessScopeResolver.ResolveAsync(context, caller.UserId, ct);
        var departments = scope.ManagedDepartmentIds;
        var notFound = ToolSupport.Answer(ToolName, ToolSupport.PersonNotFound(person));
        if (departments.Count == 0) return notFound;

        var matches = await ToolSupport.FindPeopleAsync(sender, caller, departments, person, ct);
        if (matches.Count == 0) return notFound;
        if (matches.Count > 1) return ToolSupport.WhichPerson(ToolName, person, matches);
        var who = matches[0];

        var sheets = await TimesheetScope.ApplyAsync(
            context, context.Timesheets.AsNoTracking(), caller.UserId,
            isAdmin: false, isManager: true, ct, isHrAdministrator: caller.IsHr);

        var fromDt = from.ToDateTime(TimeOnly.MinValue);
        var toExclusive = to.AddDays(1).ToDateTime(TimeOnly.MinValue);
        var rows = await sheets
            .Where(t => t.EmployeeProfileId == who.Id)
            .Where(t => t.Status != TimesheetStatus.Draft)
        // Department-less sheets are HR's reach alone.
            .Where(t => (caller.IsHr && t.DepartmentId == null) || (t.DepartmentId != null && departments.Contains(t.DepartmentId.Value)))
            .Where(t => t.PeriodEnd >= fromDt && t.PeriodStart < toExclusive)
            .Select(t => new { t.PeriodStart, t.Status, Hours = t.Entries.Select(e => e.HoursWorked).ToList() })
            .ToListAsync(ct);

        var inv = CultureInfo.InvariantCulture;
        var range = $"between {from.ToString("d MMM yyyy", inv)} and {to.ToString("d MMM yyyy", inv)}";
        if (rows.Count == 0)
            return ToolSupport.Answer(ToolName, $"No submitted timesheets for {who.DisplayName} {range}.");

        var weeks = rows.OrderBy(r => r.PeriodStart)
            .Select(r => new { r.PeriodStart, r.Status, Total = r.Hours.Sum() })
            .ToList();
        return new AssistantAnswer(ToolName,
            $"{who.DisplayName}: {weeks.Count} timesheet{(weeks.Count == 1 ? "" : "s")} {range}, {ToolSupport.Hours(weeks.Sum(w => w.Total))} hours{ToolSupport.More(weeks.Count)}",
            weeks.Take(ToolSupport.MaxItems).Select(w => new AssistantItem(
                $"Week of {w.PeriodStart.ToString("d MMM yyyy", inv)}",
                $"{w.Status} · {ToolSupport.Hours(w.Total)} hours", Link)).ToList(),
            []);
    }

    private static AssistantAnswer InvalidRange() =>
        ToolSupport.Answer(ToolName, "Please give a valid date range (yyyy-MM-dd), starting on or before its end and no longer than a year.");
}
