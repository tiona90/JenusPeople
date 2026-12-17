using Application.Core;
using Domain;
using Domain.Interfaces;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.AnnualLeaves.Support;

/// <summary>
/// Cancels a request HR returned (<see cref="AnnualLeaveStatus.Returned"/>) that its
/// owner has not resubmitted by the time its start date has passed. Until then it
/// is the employee's to resubmit or withdraw; afterwards it can no longer be the
/// leave it asked for, and left alone it would hold its dates against the overlap
/// checks and sit in "Awaiting decision" on My Leave for ever.
///
/// "Passed" is a start date before today's UTC date — the reading
/// <c>CancellationRule</c> gives "already started" — so a request starting today
/// can still be resubmitted today. Nothing is charged: a returned request never
/// was. The history row is written in the employee's name, as the leave-type
/// sweep's are, since no person made the change; the employee is emailed.
/// Driven hourly by <c>API/BackgroundServices/ReturnedLeaveExpiryService.cs</c>;
/// running it twice changes nothing.
/// </summary>
public static class ReturnedLeaveExpiry
{
    public const string ExpiredComment =
        "Cancelled automatically: it was returned for changes and not resubmitted before its start date.";

    /// <summary>
    /// Cancels every expired returned request and returns how many. Each is saved
    /// on its own, so one the employee resubmits at the same moment (a concurrency
    /// failure) is skipped rather than stopping the rest.
    /// </summary>
    public static async Task<int> RunAsync(
        AppDbContext context, IEmailService emailService, DateTime utcNow, CancellationToken cancellationToken)
    {
        var today = utcNow.Date;
        var expired = await context.AnnualLeaves
            .Where(leave => leave.Status == AnnualLeaveStatus.Returned && leave.StartDate < today)
            .ToListAsync(cancellationToken);

        var cancelled = 0;
        foreach (var leave in expired)
        {
            leave.Status = AnnualLeaveStatus.Cancelled;
            var history = new LeaveStatusHistory
            {
                Id = Guid.NewGuid().ToString(),
                AnnualLeaveId = leave.Id,
                ChangedByUserId = leave.EmployeeId,
                OldStatus = AnnualLeaveStatus.Returned,
                NewStatus = AnnualLeaveStatus.Cancelled,
                Comment = ExpiredComment,
                ChangedAt = utcNow,
            };
            context.LeaveStatusHistories.Add(history);

            try
            {
                await context.SaveChangesAsync(cancellationToken);
            }
            catch (DbUpdateConcurrencyException)
            {
                context.Entry(leave).State = EntityState.Detached;
                context.Entry(history).State = EntityState.Detached;
                continue;
            }

            cancelled++;
            await NotifyAsync(context, emailService, leave, cancellationToken);
        }

        return cancelled;
    }

    private static async Task NotifyAsync(
        AppDbContext context, IEmailService emailService, AnnualLeave leave, CancellationToken cancellationToken)
    {
        var employee = await context.Users
            .AsNoTracking()
            .Where(user => user.Id == leave.EmployeeId)
            .Select(user => new
            {
                user.Email,
                Name = !string.IsNullOrWhiteSpace(user.DisplayName) ? user.DisplayName : (user.Email ?? user.UserName ?? "Employee"),
            })
            .FirstOrDefaultAsync(cancellationToken);
        if (employee is null || string.IsNullOrWhiteSpace(employee.Email))
            return;

        var leaveName = await context.LeaveTypes
            .AsNoTracking()
            .Where(type => type.Id == leave.LeaveTypeId)
            .Select(type => type.Name)
            .FirstOrDefaultAsync(cancellationToken) ?? "leave";
        var dates = leave.StartDate.Date == leave.EndDate.Date
            ? $"{leave.StartDate:dd MMM yyyy}"
            : $"{leave.StartDate:dd MMM yyyy} – {leave.EndDate:dd MMM yyyy}";

        var body = NotificationEmail
            .To(employee.Name)
            .Sentence($"Your {leaveName} request for {dates} was returned for changes and not resubmitted before it was due to start, so it has been cancelled.")
            .Closing("If you still need the time off, please file a new request.")
            .Build();

        await emailService.SendEmailAsync(
            employee.Email, "Your returned leave request was cancelled", body.Html, body.Text, cancellationToken);
    }
}
