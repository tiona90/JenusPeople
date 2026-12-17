using Application.Core;
using Domain;
using Domain.Interfaces;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.AnnualLeaves.Commands;

/// <summary>
/// The email that puts a request in front of the employee's managers: on filing
/// (CreateAnnualLeave), and on a resubmission that starts approval again after HR
/// returned it with dates the employee then widened (EditAnnualLeave).
/// </summary>
public static class NewLeaveRequestNotification
{
    public static async Task SendAsync(
        AppDbContext context,
        IEmailService emailService,
        AnnualLeave annualLeave,
        LeaveType leaveType,
        EmployeeProfile employeeProfile,
        bool resubmitted,
        CancellationToken cancellationToken)
    {
        // The direct manager and every Manager-role user in the employee's department.
        var recipients = await ManagerNotificationRecipients.ResolveAsync(
            context, employeeProfile, cancellationToken);

        if (recipients.Count == 0)
            return;

        var employeeUser = await context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == employeeProfile.UserId, cancellationToken);

        var employeeName = employeeUser?.DisplayName ?? employeeUser?.Email ?? "Employee";
        var leaveTypeName = leaveType.Name;
        var dateRange = $"{annualLeave.StartDate:dd MMM yyyy} to {annualLeave.EndDate:dd MMM yyyy}";
        var subject = resubmitted
            ? $"Resubmitted leave request from {employeeName}"
            : $"New leave request from {employeeName}";

        // The approver decides with cover in front of them, rather than having to
        // open the request to find out whether any was arranged. This is the only
        // coverage detail that goes out before approval — see CoverageNotification
        // for why the rest waits.
        var coverage = await CoverageNotification.DescribeAsync(
            context, annualLeave.DelegateId, cancellationToken);

        foreach (var recipient in recipients)
        {
            // Sentence takes a FormattableString; a ternary of two interpolations
            // would decay to a plain string and lose the per-value encoding.
            FormattableString sentence;
            if (resubmitted)
                sentence = $"{employeeName} has resubmitted their {leaveTypeName} request for {dateRange} with changed dates, after HR returned it.";
            else
                sentence = $"You have a new {leaveTypeName} request from {employeeName} for {dateRange}.";

            // NotificationEmail encodes the display names and the free-text reason
            // for the HTML rendering.
            var body = NotificationEmail
                .To(recipient.DisplayName ?? recipient.Email)
                .Sentence(sentence)
                .Detail("Reason", annualLeave.Reason)
                .Detail("Coverage", coverage)
                .Closing("Please log in to the Annual Leave system to review and take action.")
                .Build();

            await emailService.SendEmailAsync(
                recipient.Email,
                subject,
                body.Html,
                body.Text,
                cancellationToken);
        }
    }
}
