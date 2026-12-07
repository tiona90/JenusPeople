using Domain.Services;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.AnnualLeaves.Commands;

/// <summary>
/// <c>AppSettings.BlockLeaveSpanningIntoNextYear</c>: when on, a request may not
/// end after the last day of the <em>current</em> leave year — which refuses one
/// that crosses the year end and one wholly in the next year alike.
///
/// The block lifts <c>NextYearBookingOpensDaysBeforeYearEnd</c> days before the
/// year ends (default 31: from 30 November in a calendar year). From then a
/// request may run to the end of the <em>next</em> leave year and no further. A
/// request across the boundary is charged per leave year by
/// <see cref="AnnualLeaveBalanceCalculator"/>, so days in next year are measured
/// against next year's allowance, not this year's. 0 keeps next year closed until
/// the year turns.
///
/// <c>client/src/lib/leave-limits.ts</c> mirrors this (<c>leaveYearLastDay</c>,
/// <c>leaveYearBoundaryError</c>); keep the two in step, the same way
/// <see cref="NoticePeriodRule"/> is. Nothing is checked when the switch is off or
/// there is no settings row.
/// </summary>
public static class LeaveYearBoundaryRule
{
    public static async Task<string?> CheckAsync(
        AppDbContext context,
        DateTime endDate,
        DateTime nowUtc,
        CancellationToken cancellationToken)
    {
        var settings = await context.AppSettings
            .AsNoTracking()
            .FirstOrDefaultAsync(cancellationToken);
        if (settings is null || !settings.BlockLeaveSpanningIntoNextYear)
            return null;

        var startMonth = settings.LeaveYearStartMonth;
        var key = LeaveCalculationService.GetLeaveYearKey(nowUtc, startMonth);
        var (_, yearEnd) = LeaveCalculationService.GetLeaveYearBounds(key, startMonth);

        var opensDays = settings.NextYearBookingOpensDaysBeforeYearEnd;
        var opensOn = yearEnd.Date.AddDays(-opensDays);
        var windowOpen = opensDays > 0 && nowUtc.Date >= opensOn;

        var (_, nextYearEnd) = LeaveCalculationService.GetLeaveYearBounds(key + 1, startMonth);
        var lastDay = windowOpen ? nextYearEnd : yearEnd;

        if (endDate.Date <= lastDay.Date)
            return null;

        if (windowOpen)
            return $"Leave cannot end after {nextYearEnd:d MMMM yyyy}, the last day of the next leave year.";

        return $"Leave cannot end after {yearEnd:d MMMM yyyy}, the last day of the current leave year. "
            + (opensDays > 0
                ? $"Requests for the next leave year open on {opensOn:d MMMM yyyy}."
                : "Requests for the next leave year cannot be filed yet.");
    }
}
