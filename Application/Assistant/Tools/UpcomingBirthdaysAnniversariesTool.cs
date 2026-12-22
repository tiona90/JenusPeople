using System.Globalization;
using System.Text.Json;
using Application.Assistant.Claude;
using Application.Core;
using Application.Settings.Support;
using Domain;
using Domain.Interfaces;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Assistant.Tools;

/// <summary>
/// Birthdays and work anniversaries coming up among the active people in the caller's
/// departments. A birthday is day and month only — never the year or an age. Claude-mode only.
/// </summary>
public sealed class UpcomingBirthdaysAnniversariesTool(AppDbContext context) : IAssistantTool
{
    public const string ToolName = "upcoming_birthdays_anniversaries";
    private const int DefaultDays = 30;
    private const int MaxDays = 90;

    private const string Schema = """
        {"type":"object","properties":{
        "days":{"type":"integer","description":"How many days ahead to look, 1 to 90 (optional, default 30)"}
        }}
        """;

    public ModelTool Definition { get; } = new(
        ToolName,
        "Birthdays and work anniversaries (at least one full year) in the next N days (default 30, at most 90) for active employees and managers in the caller's departments. Birthdays show day and month only.",
        Schema);

    public async Task<AssistantAnswer> RunAsync(AssistantCaller caller, JsonElement arguments, CancellationToken ct)
    {
        if (!ToolSupport.TryReadInt(arguments, "days", out var daysArg)) return ToolSupport.MustBeNumber(ToolName, "days");
        if (daysArg is not null && (daysArg < 1 || daysArg > MaxDays))
            return ToolSupport.Answer(ToolName, $"Please give a number of days between 1 and {MaxDays}.");
        var days = daysArg ?? DefaultDays;

        var scope = await ManagerAccessScopeResolver.ResolveAsync(context, caller.UserId, ct);
        var departments = scope.ManagedDepartmentIds;
        if (departments.Count == 0)
            return ToolSupport.Answer(ToolName, $"No birthdays or anniversaries in the next {days} days.");

        var settings = await context.AppSettings.AsNoTracking().FirstOrDefaultAsync(ct);
        var today = WorkingWeek.TodayLocal(settings, caller.NowUtc);
        var last = today.AddDays(days);

        var people = await context.EmployeeProfiles
            .AsNoTracking()
            .Where(ep => ep.DepartmentId != null && departments.Contains(ep.DepartmentId.Value))
            .Where(ep => ep.User != null && ep.User.IsActive
                         && !ep.User.UserRoles.Any(ur => ur.Role != null && AppRoles.Administrators.Contains(ur.Role.Name!)))
            .Select(ep => new
            {
                Name = ep.User!.DisplayName ?? ep.User.UserName ?? ep.UserId,
                ep.User.DateOfBirth,
                ep.EmploymentStartDate,
            })
            .ToListAsync(ct);

        var inv = CultureInfo.InvariantCulture;
        var events = new List<(DateOnly Date, string Name, string Subtitle)>();
        foreach (var p in people)
        {
            if (p.DateOfBirth is { } dob)
            {
                var next = NextOccurrence(dob, today);
                if (next <= last)
                    events.Add((next, p.Name, $"Birthday · {next.ToString("d MMMM", inv)}"));
            }
            if (p.EmploymentStartDate is { } start)
            {
                var next = NextOccurrence(start, today);
                var years = next.Year - start.Year;
                if (next <= last && years >= 1)
                    events.Add((next, p.Name,
                        $"Work anniversary · {next.ToString("d MMMM yyyy", inv)} · {years} year{(years == 1 ? "" : "s")}"));
            }
        }

        if (events.Count == 0)
            return ToolSupport.Answer(ToolName, $"No birthdays or anniversaries in the next {days} days.");

        var ordered = events.OrderBy(e => e.Date).ThenBy(e => e.Name, StringComparer.CurrentCulture).ToList();
        return new AssistantAnswer(ToolName,
            $"{ordered.Count} birthday{(ordered.Count == 1 ? "" : "s")} and anniversar{(ordered.Count == 1 ? "y" : "ies")} in the next {days} days{ToolSupport.More(ordered.Count)}",
            ordered.Take(ToolSupport.MaxItems).Select(e => new AssistantItem(e.Name, e.Subtitle, null)).ToList(),
            []);
    }

    /// <summary>The first date on or after <paramref name="today"/> with the month and day of <paramref name="origin"/>; 29 February falls on the 28th in a common year.</summary>
    private static DateOnly NextOccurrence(DateOnly origin, DateOnly today)
    {
        var this_ = On(origin, today.Year);
        return this_ >= today ? this_ : On(origin, today.Year + 1);
    }

    private static DateOnly On(DateOnly origin, int year) =>
        new(year, origin.Month, Math.Min(origin.Day, DateTime.DaysInMonth(year, origin.Month)));
}
