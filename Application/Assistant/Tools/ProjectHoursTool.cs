using System.Globalization;
using System.Text.Json;
using Application.Assistant.Claude;
using Application.Core;
using Application.EmployeeProfiles.Queries;
using Application.Settings.Support;
using Application.Timesheets.Support;
using Domain;
using Domain.Interfaces;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Assistant.Tools;

/// <summary>
/// Hours logged on one project by the people in the caller's departments, for a date
/// range (default: the current month in the org's zone). Claude-mode only: it is not an
/// intent and has no keyword. Output is names, dates and hours — never entry notes.
/// </summary>
public sealed class ProjectHoursTool(AppDbContext context, ISender sender) : IAssistantTool
{
    public const string ToolName = "project_hours";
    private const int MaxRangeDays = 366;
    private const string Link = "/timesheets-management";

    private const string Schema = """
        {"type":"object","properties":{
        "project":{"type":"string","description":"Project name or code"},
        "person":{"type":"string","description":"Only this person's hours (optional)"},
        "from":{"type":"string","description":"Start date yyyy-MM-dd (optional, default the first of the current month)"},
        "to":{"type":"string","description":"End date yyyy-MM-dd, inclusive (optional, default the end of the current month)"}
        },"required":["project"]}
        """;

    public IReadOnlyList<AssistantRole> Roles => AssistantRoleSets.HrAndManager;

    public ModelTool Definition { get; } = new(
        ToolName,
        "Total hours logged on a project by people in the caller's departments, per person, for a date range. Counts submitted, approved, rejected and resubmitted timesheets (not drafts).",
        Schema);

    public async Task<AssistantAnswer> RunAsync(AssistantCaller caller, JsonElement arguments, CancellationToken ct)
    {
        // A present argument of the wrong type is an error to report, never one to ignore:
        // dropping "person": 123 would answer for everyone.
        if (!TryReadString(arguments, "project", out var projectText)) return MustBeText("project");
        if (!TryReadString(arguments, "person", out var person)) return MustBeText("person");
        if (!TryReadString(arguments, "from", out var fromText)) return InvalidRange();
        if (!TryReadString(arguments, "to", out var toText)) return InvalidRange();
        if (projectText is null)
            return Answer("Which project? Give me its name or code.");

        var settings = await context.AppSettings.AsNoTracking().FirstOrDefaultAsync(ct);
        var today = WorkingWeek.TodayLocal(settings, caller.NowUtc);

        DateOnly? from = null, to = null;
        if (fromText is not null)
        {
            if (!TryParseDate(fromText, out var f)) return InvalidRange();
            from = f;
        }
        if (toText is not null)
        {
            if (!TryParseDate(toText, out var t)) return InvalidRange();
            to = t;
        }
        // One end given: the other is the edge of that date's month.
        if (from is null && to is null)
        {
            from = new DateOnly(today.Year, today.Month, 1);
            to = EndOfMonth(from.Value);
        }
        else if (to is null) to = EndOfMonth(from!.Value);
        else if (from is null) from = new DateOnly(to.Value.Year, to.Value.Month, 1);

        if (from > to || to.Value.DayNumber - from.Value.DayNumber + 1 > MaxRangeDays)
            return InvalidRange();

        var scope = await ManagerAccessScopeResolver.ResolveAsync(context, caller.UserId, ct);
        var departments = scope.ManagedDepartmentIds;
        var notFoundProject = Answer($"I couldn't find a project called {projectText} in your departments.");
        if (departments.Count == 0) return notFoundProject;

        var reachable = await context.ProjectDepartments
            .Where(pd => departments.Contains(pd.DepartmentId))
            .Select(pd => pd.Project!)
            .Distinct()
            .Select(p => new { p.Id, p.Name, p.Code })
            .ToListAsync(ct);

        var wanted = IntentMatcher.Normalise(projectText);
        var exact = reachable.Where(p => IntentMatcher.Normalise(p.Code) == wanted
                                         || IntentMatcher.Normalise(p.Name) == wanted).ToList();
        var matches = exact.Count > 0
            ? exact
            : reachable.Where(p => wanted.Length > 0 && IntentMatcher.Normalise(p.Name).Contains(wanted)).ToList();
        if (matches.Count == 0) return notFoundProject;
        if (matches.Count > 1)
            return new AssistantAnswer(ToolName,
                $"More than one project matches {projectText} — which one?",
                matches.OrderBy(p => p.Name).Select(p => new AssistantItem(p.Name, p.Code, null)).ToList(), []);
        var project = matches[0];

        List<string>? profileIds = null;
        if (person is not null)
        {
            var profiles = await sender.Send(new GetEmployeeProfileList.Query
            {
                RequestingUserId = caller.UserId,
                IsManager = true,
                NowUtc = caller.NowUtc,
            }, ct);
            var terms = IntentMatcher.Normalise(person).Split(' ', StringSplitOptions.RemoveEmptyEntries);
            profileIds = profiles
                .Where(p => p.DepartmentId is not null && departments.Contains(p.DepartmentId.Value))
                .Where(p => caller.IsHr || p.UserId != caller.UserId)
                .Where(p =>
                {
                    var words = IntentMatcher.Normalise(p.DisplayName).Split(' ', StringSplitOptions.RemoveEmptyEntries);
                    return terms.Length > 0 && terms.All(t => words.Any(w => w.StartsWith(t, StringComparison.Ordinal)));
                })
                .Select(p => p.Id)
                .ToList();
            if (profileIds.Count == 0)
                return Answer($"I couldn't find anyone called {person} in your departments.");
        }

        var sheets = await TimesheetScope.ApplyAsync(
            context, context.Timesheets.AsNoTracking(), caller.UserId,
            isAdmin: false, isManager: true, ct, isHrAdministrator: caller.IsHr);

        var fromDt = from.Value.ToDateTime(TimeOnly.MinValue);
        var toExclusive = to.Value.AddDays(1).ToDateTime(TimeOnly.MinValue);
        var rows = await sheets
            .Where(t => t.Status != TimesheetStatus.Draft)
        // Department-less sheets are HR's reach alone.
            .Where(t => (caller.IsHr && t.DepartmentId == null) || (t.DepartmentId != null && departments.Contains(t.DepartmentId.Value)))
            .Where(t => profileIds == null || profileIds.Contains(t.EmployeeProfileId))
            .SelectMany(t => t.Entries
                .Where(e => e.ProjectId == project.Id && e.Date >= fromDt && e.Date < toExclusive)
                .Select(e => new { Id = t.EmployeeProfileId, Name = t.Employee!.User!.DisplayName, e.HoursWorked }))
            .ToListAsync(ct);

        var range = Describe(from.Value, to.Value);
        var perPerson = rows
            .GroupBy(r => r.Id)
            .Select(g => new { Name = g.First().Name, Hours = g.Sum(r => r.HoursWorked) })
            .Where(g => g.Hours > 0)
            .OrderByDescending(g => g.Hours).ThenBy(g => g.Name)
            .ToList();

        if (perPerson.Count == 0)
            return Answer($"No hours logged on {project.Name} {range}.");

        var total = perPerson.Sum(g => g.Hours);
        return new AssistantAnswer(ToolName,
            $"{project.Name}: {Hours(total)} hours {range}",
            perPerson.Select(g => new AssistantItem(g.Name, $"{Hours(g.Hours)} hours", Link)).ToList(), []);
    }

    private static AssistantAnswer Answer(string text) => new(ToolName, text, [], []);

    private static AssistantAnswer InvalidRange() =>
        Answer("Please give a valid date range (yyyy-MM-dd), starting on or before its end and no longer than a year.");

    private static string Hours(decimal h) => h.ToString("0.##", CultureInfo.InvariantCulture);

    private static DateOnly EndOfMonth(DateOnly d) => new(d.Year, d.Month, DateTime.DaysInMonth(d.Year, d.Month));

    private static string Describe(DateOnly from, DateOnly to) =>
        from.Day == 1 && to == EndOfMonth(from) && from.Year == to.Year && from.Month == to.Month
            ? "in " + from.ToString("MMMM yyyy", CultureInfo.InvariantCulture)
            : $"between {from.ToString("d MMM yyyy", CultureInfo.InvariantCulture)} and {to.ToString("d MMM yyyy", CultureInfo.InvariantCulture)}";

    private static bool TryParseDate(string s, out DateOnly d) =>
        DateOnly.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out d);

    private static AssistantAnswer MustBeText(string name) => Answer($"`{name}` must be text.");

    /// <summary>False only when the property is present with a non-string, non-null value; absent, null and blank give a null <paramref name="value"/>.</summary>
    private static bool TryReadString(JsonElement args, string name, out string? value)
    {
        value = null;
        if (args.ValueKind != JsonValueKind.Object || !args.TryGetProperty(name, out var p)) return true;
        if (p.ValueKind == JsonValueKind.Null) return true;
        if (p.ValueKind != JsonValueKind.String) return false;
        var s = p.GetString();
        value = string.IsNullOrWhiteSpace(s) ? null : s.Trim();
        return true;
    }
}
