using Application.AnnualLeaves.Support;
using Persistence;

namespace API.BackgroundServices;

// Keeps the stored EmployeeProfile.LeaveBalance in step with the leave year: once
// at startup, then hourly asks LeaveYearBalanceResync whether the leave year has
// turned since the last sync, and if so re-syncs every profile. The rule lives in
// Application so it runs against a real DbContext in tests; this owns the timer.
//
// The last synced year is kept in memory on purpose: the sync is idempotent, so a
// restart only costs one extra pass over the profiles, and it also repairs any
// figure that drifted while the process was down. A failed pass leaves the year
// unrecorded and is retried an hour later.
public class LeaveBalanceResyncService(
    IServiceScopeFactory scopeFactory,
    ILogger<LeaveBalanceResyncService> logger) : BackgroundService
{
    private static readonly TimeSpan CheckInterval = TimeSpan.FromHours(1);

    private int? _lastSyncedLeaveYear;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(CheckInterval);
        do
        {
            try
            {
                using var scope = scopeFactory.CreateScope();
                var context = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var year = await LeaveYearBalanceResync.RunIfNewLeaveYearAsync(
                    context, _lastSyncedLeaveYear, DateTime.UtcNow, stoppingToken);
                if (year != _lastSyncedLeaveYear)
                    logger.LogInformation("Leave balances re-synced for leave year {LeaveYear}.", year);
                _lastSyncedLeaveYear = year;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Leave balance re-sync failed; retrying in {Interval}.", CheckInterval);
            }
        }
        while (await SafeWaitAsync(timer, stoppingToken));
    }

    private static async Task<bool> SafeWaitAsync(PeriodicTimer timer, CancellationToken ct)
    {
        try { return await timer.WaitForNextTickAsync(ct); }
        catch (OperationCanceledException) { return false; }
    }
}
