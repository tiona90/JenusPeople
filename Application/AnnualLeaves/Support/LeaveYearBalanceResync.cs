using Application.AnnualLeaves.Commands;
using Domain.Services;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.AnnualLeaves.Support;

/// <summary>
/// Re-syncs every stored <c>EmployeeProfile.LeaveBalance</c> when the leave year
/// turns. The balance check never reads the stored figure — it recomputes the year,
/// carry-in included, from approved leave — but the low-balance reminder and HR's
/// "balances to watch" do, and nothing else rewrites it unless something touches
/// the profile. Without this they read last year's remainder from the first day of
/// the new year.
///
/// Idempotent: a sync writes what the leave rows already say, so running it twice
/// changes nothing. That is why "already done this year" is kept in memory by the
/// hosted service (<c>LeaveBalanceResyncService</c>) rather than in a table — a
/// restart simply syncs once more.
/// </summary>
public static class LeaveYearBalanceResync
{
    /// <summary>
    /// Syncs every profile unless <paramref name="lastSyncedLeaveYear"/> is already
    /// the leave year <paramref name="utcNow"/> falls in, and returns that leave year
    /// for the caller to pass next time. UTC, because
    /// <see cref="AnnualLeaveBalanceCalculator.SyncCurrentYearBalanceAsync"/> measures
    /// the current year on the UTC clock. Throws if the save fails (an approval for
    /// one of the profiles committing at the same moment trips its
    /// <c>LedgerVersion</c> token); the caller then tries again on its next pass.
    /// </summary>
    public static async Task<int> RunIfNewLeaveYearAsync(
        AppDbContext context, int? lastSyncedLeaveYear, DateTime utcNow, CancellationToken cancellationToken)
    {
        var startMonth = await LeaveYearQueries.GetLeaveYearStartMonthAsync(context, cancellationToken);
        var leaveYear = LeaveCalculationService.GetLeaveYearKey(utcNow, startMonth);
        if (leaveYear == lastSyncedLeaveYear)
            return leaveYear;

        var profiles = await context.EmployeeProfiles.ToListAsync(cancellationToken);
        foreach (var profile in profiles)
            await AnnualLeaveBalanceCalculator.SyncCurrentYearBalanceAsync(context, profile, cancellationToken, utcNow);
        if (profiles.Count > 0)
            await context.SaveChangesAsync(cancellationToken);

        return leaveYear;
    }
}
