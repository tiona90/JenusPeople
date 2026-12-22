using Application.Core;
using Application.Timesheets.Support;
using Domain;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Assistant.Intents;

/// <summary>Who has not submitted the latest week past its deadline, in the caller's departments.</summary>
public sealed class TimesheetsMissingIntent(AppDbContext context) : IAssistantIntent
{
    public IntentDefinition Definition => HrIntentDefinitions.TimesheetsMissing;

    public IReadOnlyList<AssistantRole> Roles => AssistantRoleSets.HrAndManager;

    public async Task<AssistantAnswer> RunAsync(AssistantCaller caller, string? argument, CancellationToken ct)
    {
        var settings = await context.AppSettings.AsNoTracking().FirstOrDefaultAsync(ct) ?? new AppSettings();
        var weekStart = TimesheetDeadline.LatestWeekPastDeadline(settings, caller.NowUtc);

        // An empty set is nobody, never everyone.
        var scope = await ManagerAccessScopeResolver.ResolveAsync(context, caller.UserId, ct);
        var owed = await OwedTimesheets.LoadAsync(context, weekStart, scope.ManagedDepartmentIds, ct);

        // A Manager's own timesheet is not the team's: the dashboard's "missing" list is their members.
        var items = owed
            .Where(o => caller.IsHr || o.UserId != caller.UserId)
            .OrderBy(o => o.DisplayName)
            .Select(o => new AssistantItem(o.DisplayName, Subtitle(o), "/timesheets-management"))
            .ToList();

        var week = weekStart.ToString("d MMM", System.Globalization.CultureInfo.InvariantCulture);
        var text = items.Count == 0
            ? $"Everyone has submitted the week of {week}."
            : $"{items.Count} {(items.Count == 1 ? "hasn't" : "haven't")} submitted the week of {week}.";
        return new AssistantAnswer(Definition.Id, text, items, []);
    }

    private static string Subtitle(OwedTimesheet o)
    {
        var state = o.Statuses.Count == 0 ? "Not started"
            : o.Statuses.Contains(TimesheetStatus.Rejected) ? "Rejected, not resubmitted"
            : "Draft";
        return o.DepartmentName is null ? state : $"{state} · {o.DepartmentName}";
    }
}
