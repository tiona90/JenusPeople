using Application.Core;
using Domain;
using Domain.Interfaces;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.AnnualLeaves.Commands;

/// <summary>
/// Tells the employee's managers that a request HR returned has been resubmitted
/// and is back with HR. A resubmission inside HR's dates goes straight to HR, so no
/// manager decision is asked of anyone — but the manager approved this request at
/// stage one and was told when HR returned it (<see cref="ManagerReversalNotification"/>),
/// so they hear how it ended up too. A resubmission that starts approval again
/// emails them through <see cref="NewLeaveRequestNotification"/> instead.
/// The recipients are the ones <see cref="ManagerNotificationRecipients"/> resolves,
/// minus the employee; a deactivated manager is never mailed.
/// </summary>
public static class ManagerResubmitNotification
{
    public const string SubjectPrefix = "Leave resubmitted to HR:";

    public static async Task SendAsync(
        AppDbContext context,
        IEmailService emailService,
        AnnualLeave annualLeave,
        string? leaveTypeName,
        EmployeeProfile employeeProfile,
        CancellationToken cancellationToken)
    {
        var recipients = await ManagerNotificationRecipients.ResolveAsync(context, employeeProfile, cancellationToken);
        recipients.RemoveAll(r => r.UserId == annualLeave.EmployeeId);
        if (recipients.Count == 0)
            return;

        var employeeName = await context.Users
            .AsNoTracking()
            .Where(u => u.Id == annualLeave.EmployeeId)
            .Select(u => !string.IsNullOrWhiteSpace(u.DisplayName) ? u.DisplayName : (u.Email ?? u.UserName ?? ""))
            .FirstOrDefaultAsync(cancellationToken);
        if (string.IsNullOrWhiteSpace(employeeName))
            employeeName = "Employee";

        var leaveName = leaveTypeName ?? "leave";
        var dateRange = $"{annualLeave.StartDate:dd MMM yyyy} to {annualLeave.EndDate:dd MMM yyyy}";
        var subject = $"{SubjectPrefix} {employeeName}";

        foreach (var recipient in recipients)
        {
            var body = NotificationEmail
                .To(recipient.DisplayName ?? recipient.Email)
                .Sentence($"{employeeName} resubmitted their {leaveName} request for {dateRange} after HR returned it. The dates are inside the ones you approved, so it is back with HR for the final decision.")
                .Closing("No action is needed from you.")
                .Build();

            await emailService.SendEmailAsync(recipient.Email, subject, body.Html, body.Text, cancellationToken);
        }
    }
}
