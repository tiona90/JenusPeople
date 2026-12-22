using Application.Attendance.Queries;
using Application.Attendance.Support;
using Application.Settings.Support;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Assistant.Intents;

/// <summary>
/// Who is late, not checked in or over their break today, in the caller's departments.
/// HR reads <see cref="GetCompanyAttendance"/> (the company dashboard); a Manager reads
/// <see cref="GetTeamAttendance"/> (their Team Attendance board, which leaves the caller out
/// and has no department-less people) with the same rules for lateness, the not-checked-in
/// grace and the break allowance.
/// </summary>
public sealed class AttendanceIssuesIntent(AppDbContext context, ISender sender) : IAssistantIntent
{
    public IntentDefinition Definition => HrIntentDefinitions.AttendanceIssues;

    public IReadOnlyList<AssistantRole> Roles => AssistantRoleSets.HrAndManager;

    private sealed record Issue(string ProfileId, string Name, string Kind, DateTime? CheckInAt, int? Minutes);

    public async Task<AssistantAnswer> RunAsync(AssistantCaller caller, string? argument, CancellationToken ct)
    {
        var settings = await context.AppSettings.AsNoTracking().FirstOrDefaultAsync(ct);
        var schedule = WorkingDaySchedule.From(settings);

        var people = caller.IsHr
            ? await HrIssuesAsync(caller, ct)
            : await ManagerIssuesAsync(caller, settings, schedule, ct);
        var link = caller.IsHr ? "/attendance-management" : "/team-attendance";

        var items = people.Select(p => new AssistantItem(
            p.Name,
            p.Kind switch
            {
                "not-checked-in" => "Not checked in",
                "late" when p.CheckInAt is { } at =>
                    $"Checked in {schedule.LocalTimeOf(at):HH:mm}, {p.Minutes} min late",
                "late" => $"{p.Minutes} min late",
                _ => $"{p.Minutes} min over break",
            },
            link)).ToList();

        var distinct = people.Select(p => p.ProfileId).Distinct().Count();
        var text = distinct == 0
            ? "Nobody is late, missing or over their break today."
            : $"{distinct} {(distinct == 1 ? "needs" : "need")} a look today:";
        return new AssistantAnswer(Definition.Id, text, items, []);
    }

    private async Task<List<Issue>> HrIssuesAsync(AssistantCaller caller, CancellationToken ct)
    {
        var result = await sender.Send(new GetCompanyAttendance.Query
        {
            RequestingUserId = caller.UserId,
            ScopeToCaller = true,
            NowUtc = caller.NowUtc,
        }, ct);

        return result.IsSuccess
            ? result.Value!.IssuePeople
                .Select(p => new Issue(p.ProfileId, p.EmployeeName, p.Kind, p.CheckInAt, p.Minutes)).ToList()
            : [];
    }

    private async Task<List<Issue>> ManagerIssuesAsync(
        AssistantCaller caller, Domain.AppSettings? settings, WorkingDaySchedule schedule, CancellationToken ct)
    {
        var result = await sender.Send(new GetTeamAttendance.Query
        {
            RequestingUserId = caller.UserId,
            IsAdmin = false,
            NowUtc = caller.NowUtc,
        }, ct);
        if (!result.IsSuccess) return [];

        // An empty morning is not an absence until the same grace the company dashboard waits.
        var reportAbsences = schedule.IsPastStart(caller.NowUtc, GetCompanyAttendance.NotCheckedInGraceMinutes)
            && await WorkingWeek.IsWorkingDayAsync(context, settings, WorkingWeek.TodayLocal(settings, caller.NowUtc), ct);

        var notCheckedIn = new List<Issue>();
        var late = new List<Issue>();
        var overBreak = new List<Issue>();
        foreach (var m in result.Value!.Members)
        {
            if (m.Status == "leave") continue;
            if (m.CheckInAt is null)
            {
                if (reportAbsences) notCheckedIn.Add(new Issue(m.EmployeeId, m.EmployeeName, "not-checked-in", null, null));
                continue;
            }
            if (schedule.IsLate(m.CheckInAt.Value))
                late.Add(new Issue(m.EmployeeId, m.EmployeeName, "late", m.CheckInAt, schedule.MinutesLate(m.CheckInAt.Value)));
            if (m.BreakVarianceMinutes is > 0)
                overBreak.Add(new Issue(m.EmployeeId, m.EmployeeName, "over-break", m.CheckInAt, m.BreakVarianceMinutes));
        }

        // The same order the HR list uses: kind, then name.
        return notCheckedIn.Concat(late).Concat(overBreak)
            .OrderBy(p => p.Kind switch { "not-checked-in" => 0, "late" => 1, _ => 2 })
            .ThenBy(p => p.Name, StringComparer.OrdinalIgnoreCase)
            .ToList();
    }
}
