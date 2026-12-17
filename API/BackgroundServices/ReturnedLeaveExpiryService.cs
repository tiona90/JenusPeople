using Application.AnnualLeaves.Support;
using Domain.Interfaces;
using Persistence;

namespace API.BackgroundServices;

// Cancels returned leave requests nobody resubmitted before they were due to
// start: once at startup, then hourly. The rule lives in Application
// (ReturnedLeaveExpiry) so it runs against a real DbContext in tests; this owns
// the timer. Idempotent, so a restart only costs one extra pass, and a failed
// pass is simply retried an hour later.
public class ReturnedLeaveExpiryService(
    IServiceScopeFactory scopeFactory,
    ILogger<ReturnedLeaveExpiryService> logger) : BackgroundService
{
    private static readonly TimeSpan CheckInterval = TimeSpan.FromHours(1);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(CheckInterval);
        do
        {
            try
            {
                using var scope = scopeFactory.CreateScope();
                var context = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var emailService = scope.ServiceProvider.GetRequiredService<IEmailService>();
                var cancelled = await ReturnedLeaveExpiry.RunAsync(context, emailService, DateTime.UtcNow, stoppingToken);
                if (cancelled > 0)
                    logger.LogInformation("Cancelled {Count} returned leave request(s) not resubmitted before their start date.", cancelled);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Returned leave expiry failed; retrying in {Interval}.", CheckInterval);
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
