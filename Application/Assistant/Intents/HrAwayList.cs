using System.Globalization;
using Application.AnnualLeaves.DTOs;
using Application.AnnualLeaves.Queries;
using Application.Settings.Support;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Assistant.Intents;

/// <summary>
/// Who is on approved leave inside a window of calendar dates, read through the
/// same <see cref="GetAnnualLeaveList"/> the HR and Team Leave pages use (HR flags
/// give the caller's departments plus department-less rows; a Manager gets their
/// departments alone).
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
            // Department-less leave is HR's reach alone; a Manager has their departments.
            IsHrAdministrator = caller.IsHr,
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
                Subtitle(l),
                "/leave-management"))
            .ToList();

        // People, not leave rows: one person with two leaves in the window is one away.
        var people = away.Select(l => l.EmployeeId).Distinct().Count();
        var text = people == 0 ? $"Nobody is away {whenLabel}." : $"{people} away {whenLabel}";
        return new AssistantAnswer(intentId, text, items, []);
    }

    private static string Subtitle(AnnualLeaveDto l)
    {
        var dates = string.Create(CultureInfo.InvariantCulture, $"{l.StartDate:ddd d MMM} – {l.EndDate:ddd d MMM}");
        return string.IsNullOrEmpty(l.DepartmentName) ? dates : $"{l.DepartmentName} · {dates}";
    }
}
