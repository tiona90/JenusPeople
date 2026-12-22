using Application.Attendance.Queries;
using Application.Attendance.Support;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Assistant.Intents;

/// <summary>Who is late, not checked in or over their break today, in the caller's departments.</summary>
public sealed class AttendanceIssuesIntent(AppDbContext context, ISender sender) : IAssistantIntent
{
    public IntentDefinition Definition => HrIntentDefinitions.AttendanceIssues;

    public async Task<AssistantAnswer> RunAsync(AssistantCaller caller, string? argument, CancellationToken ct)
    {
        var result = await sender.Send(new GetCompanyAttendance.Query
        {
            RequestingUserId = caller.UserId,
            ScopeToCaller = true,
            NowUtc = caller.NowUtc,
        }, ct);

        var people = result.IsSuccess ? result.Value!.IssuePeople : [];
        var settings = await context.AppSettings.AsNoTracking().FirstOrDefaultAsync(ct);
        var schedule = WorkingDaySchedule.From(settings);

        var items = people.Select(p => new AssistantItem(
            p.EmployeeName,
            p.Kind switch
            {
                "not-checked-in" => "Not checked in",
                "late" when p.CheckInAt is { } at =>
                    $"Checked in {schedule.LocalTimeOf(at):HH:mm}, {p.Minutes} min late",
                "late" => $"{p.Minutes} min late",
                _ => $"{p.Minutes} min over break",
            },
            "/attendance-management")).ToList();

        var distinct = people.Select(p => p.ProfileId).Distinct().Count();
        var text = distinct == 0
            ? "Nobody is late, missing or over their break today."
            : $"{distinct} {(distinct == 1 ? "needs" : "need")} a look today:";
        return new AssistantAnswer(Definition.Id, text, items, []);
    }
}
