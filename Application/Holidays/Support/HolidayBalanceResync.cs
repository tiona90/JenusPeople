using Application.AnnualLeaves.Commands;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Holidays.Support;

/// <summary>
/// The balance check recounts approved leave against the holiday calendar as it
/// stands (<see cref="AnnualLeaveBalanceCalculator"/>), so a date added or removed
/// changes what leave already approved over it costs. The stored
/// <c>EmployeeProfile.LeaveBalance</c> every screen quotes is re-synced after each
/// edit so it agrees with what the next approval enforces. The per-child ledger is
/// computed on every read and needs nothing.
/// </summary>
public static class HolidayBalanceResync
{
    public static async Task ResyncAllAsync(AppDbContext context, CancellationToken cancellationToken)
    {
        var profiles = await context.EmployeeProfiles.ToListAsync(cancellationToken);
        foreach (var profile in profiles)
            await AnnualLeaveBalanceCalculator.SyncCurrentYearBalanceAsync(context, profile, cancellationToken);
        if (profiles.Count > 0)
            await context.SaveChangesAsync(cancellationToken);
    }
}
