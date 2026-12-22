using Application.AnnualLeaves.Queries;
using Application.Settings.Support;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Assistant.Intents;

/// <summary>
/// Who is on approved leave inside a window of calendar dates, read through the
/// same <see cref="GetAnnualLeaveList"/> the HR pages use (HR flags, so the
/// caller's departments and department-less rows, nothing more).
/// </summary>
internal static class HrAwayList
{
    public static async Task<DateOnly> TodayAsync(AppDbContext context, AssistantCaller caller, CancellationToken ct)
    {
        var settings = await context.AppSettings.AsNoTracking().FirstOrDefaultAsync(ct);
        return WorkingWeek.TodayLocal(settings, caller.NowUtc);
    }

    public static async Task<AssistantAnswer> RunAsync(
        ISender sender,
        AssistantCaller caller,
        string intentId,
        DateOnly windowStart,
        DateOnly windowEnd,
        string whenLabel,
        CancellationToken ct)
    {
        var leaves = await sender.Send(new GetAnnualLeaveList.Query
        {
            RequestingUserId = caller.UserId,
            IsManager = true,
            IsHrAdministrator = true,
            OpenOnly = false,
        }, ct);

        var from = windowStart.ToDateTime(TimeOnly.MinValue);
        var to = windowEnd.ToDateTime(TimeOnly.MinValue);

        var away = leaves.Items
            .Where(l => l.Status == "Approved" && l.StartDate.Date <= to && l.EndDate.Date >= from)
            .OrderBy(l => l.StartDate.Date)
            .ThenBy(l => l.EmployeeName)
            .ToList();

        var items = away
            .Select(l => new AssistantItem(
                l.EmployeeName,
                $"{l.DepartmentName} · {l.StartDate:ddd d MMM} – {l.EndDate:ddd d MMM}",
                "/leave-management"))
            .ToList();

        var text = items.Count == 0 ? $"Nobody is away {whenLabel}." : $"{items.Count} away {whenLabel}";
        return new AssistantAnswer(intentId, text, items, []);
    }
}
