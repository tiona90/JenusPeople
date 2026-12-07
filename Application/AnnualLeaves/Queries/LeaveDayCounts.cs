using Application.AnnualLeaves.Commands;
using Application.AnnualLeaves.DTOs;
using Domain;
using Domain.Services;
using Persistence;

namespace Application.AnnualLeaves.Queries;

/// <summary>
/// Gives each <see cref="AnnualLeaveDto.TotalDays"/> the figure the balance check
/// charges: weekends <em>and</em> public holidays left out. The entity's own
/// <c>TotalDays</c> ignores holidays (it has no calendar to read), so a request
/// over 1 January was listed as 3 days and charged 2. One read of the cached
/// holidays covers the whole page of requests.
/// </summary>
internal static class LeaveDayCounts
{
    public static async Task ApplyAsync(
        AppDbContext context, IReadOnlyCollection<AnnualLeaveDto> leaves, CancellationToken cancellationToken)
    {
        if (leaves.Count == 0) return;

        var holidays = await LeaveYearQueries.GetHolidaySetAsync(
            context, leaves.Min(l => l.StartDate), leaves.Max(l => l.EndDate), cancellationToken);
        if (holidays.Count == 0) return;

        foreach (var leave in leaves)
        {
            var duration = Enum.TryParse<LeaveDuration>(leave.Duration, out var parsed) ? parsed : LeaveDuration.Full;
            leave.TotalDays = LeaveCalculationService.CalculateChargeableDays(
                leave.StartDate, leave.EndDate, duration, holidays);
        }
    }
}
