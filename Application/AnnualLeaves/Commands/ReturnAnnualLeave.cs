using Application.AnnualLeaves.DTOs;
using Application.Core;
using Domain;
using Domain.Interfaces;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.AnnualLeaves.Commands;

/// <summary>
/// Return: instead of rejecting a request at their stage outright, the decider
/// narrows its dates, says why, and hands it back to the employee, who resubmits
/// (EditAnnualLeave) or withdraws it. Each stage returns only its own: a Manager a
/// Pending request waiting on the manager, an HR Administrator one at HR's stage
/// (or a Pending one on a type with no manager stage). A resubmission goes back to
/// whoever returned it — see <see cref="LeaveReturnRule"/>. Nothing is charged —
/// the balance is checked at approval as always.
/// </summary>
public class ReturnAnnualLeave
{
    public const string DecidersOnlyMessage = "Only a Manager or an HR Administrator can return a leave request.";
    public const string NotWithManagerMessage = "Only a request waiting on the manager's decision can be returned.";

    public class Command : IRequest<Result<Unit>>
    {
        public required string LeaveId { get; set; }
        public required ReturnLeaveRequest Request { get; set; }
        public string ChangedByUserId { get; set; } = string.Empty;
        /// <summary>The caller is an HR Administrator.</summary>
        public bool IsAdmin { get; set; }
        /// <summary>The caller is a Manager.</summary>
        public bool IsManager { get; set; }
    }

    public class Handler(AppDbContext context, IEmailService emailService) : IRequestHandler<Command, Result<Unit>>
    {
        public async Task<Result<Unit>> Handle(Command request, CancellationToken cancellationToken)
        {
            var annualLeave = await context.AnnualLeaves.FindAsync([request.LeaveId], cancellationToken);
            if (annualLeave is null)
                return Result<Unit>.Failure("Cannot find the annual leave.");

            if (string.IsNullOrWhiteSpace(request.ChangedByUserId))
                return Result<Unit>.Failure("User context is required.");

            if (!request.IsAdmin && !request.IsManager)
                return Result<Unit>.Failure(DecidersOnlyMessage);

            // Nobody decides their own leave, and returning is a decision.
            if (annualLeave.EmployeeId == request.ChangedByUserId)
                return Result<Unit>.Failure(UpdateLeaveStatus.OwnLeaveMessage);

            // The same reach as UpdateLeaveStatus: the caller's departments, plus —
            // for an HR Administrator — a department-less (administrator's own) leave.
            var scope = await ManagerAccessScopeResolver.ResolveAsync(context, request.ChangedByUserId, cancellationToken);
            var inScope = (annualLeave.DepartmentId.HasValue && scope.ManagedDepartmentIds.Contains(annualLeave.DepartmentId.Value))
                || scope.DirectReportUserIds.Contains(annualLeave.EmployeeId)
                || (request.IsAdmin && !annualLeave.DepartmentId.HasValue);
            if (!inScope)
                return Result<Unit>.Failure("You can only change status for leaves in your managed scope.");

            var leaveType = await context.LeaveTypes
                .AsNoTracking()
                .FirstOrDefaultAsync(type => type.Id == annualLeave.LeaveTypeId, cancellationToken);

            // Only what the caller could approve right now. HR: the HR stage, or a
            // Pending row on a type with no manager stage (nobody else could decide
            // it). A Manager: a Pending row waiting on the manager.
            var oldStatus = annualLeave.Status;
            var hrStage = oldStatus == AnnualLeaveStatus.AwaitingHrApproval
                || (oldStatus == AnnualLeaveStatus.Pending && !ApprovalStageRule.IsWithManager(leaveType, oldStatus));
            var managerStage = ApprovalStageRule.IsWithManager(leaveType, oldStatus);
            if (!(request.IsAdmin && hrStage) && !(request.IsManager && managerStage))
            {
                if (request.IsAdmin)
                    return Result<Unit>.Failure(LeaveReturnRule.NotWithHrMessage);
                return Result<Unit>.Failure(oldStatus == AnnualLeaveStatus.AwaitingHrApproval
                    ? ApprovalStageRule.AwaitingHrMessage
                    : NotWithManagerMessage);
            }

            var justification = request.Request.Comment?.Trim() ?? string.Empty;
            if (justification.Length == 0)
                return Result<Unit>.Failure(LeaveReturnRule.JustificationRequiredMessage);
            if (justification.Length > 500)
                return Result<Unit>.Failure("The justification cannot be longer than 500 characters.");

            /* Inside the request's own dates only. That is what lets a resubmission
               inside HR's dates go straight back to HR: the manager already approved
               a range at least that wide. A narrower range also cannot newly break
               the half-day, maximum, overlap or year-boundary rules. */
            var newStart = request.Request.StartDate.Date;
            var newEnd = request.Request.EndDate.Date;
            var oldStart = annualLeave.StartDate.Date;
            var oldEnd = annualLeave.EndDate.Date;
            if (newStart > newEnd || newStart < oldStart || newEnd > oldEnd)
                return Result<Unit>.Failure(LeaveReturnRule.OutsideRequestMessage);

            annualLeave.StartDate = newStart;
            annualLeave.EndDate = newEnd;
            annualLeave.Status = AnnualLeaveStatus.Returned;

            var datesChanged = newStart != oldStart || newEnd != oldEnd;
            var comment = datesChanged
                ? $"Dates changed from {Range(oldStart, oldEnd)} to {Range(newStart, newEnd)}. {justification}"
                : justification;

            context.LeaveStatusHistories.Add(new LeaveStatusHistory
            {
                Id = Guid.NewGuid().ToString(),
                AnnualLeaveId = annualLeave.Id,
                ChangedByUserId = request.ChangedByUserId,
                OldStatus = oldStatus,
                NewStatus = AnnualLeaveStatus.Returned,
                Comment = comment,
                ChangedAt = DateTime.UtcNow,
            });

            try
            {
                await context.SaveChangesAsync(cancellationToken);
            }
            catch (DbUpdateConcurrencyException)
            {
                return Result<Unit>.Failure(ConcurrencyError.Message);
            }

            // The managers approved the wider dates; tell them HR changed them.
            var employeeProfile = await context.EmployeeProfiles
                .AsNoTracking()
                .FirstOrDefaultAsync(ep => ep.Id == annualLeave.EmployeeProfileId, cancellationToken);
            if (employeeProfile is not null)
            {
                await ManagerReversalNotification.SendAsync(
                    context, emailService, annualLeave, leaveType?.Name, employeeProfile,
                    oldStatus, AnnualLeaveStatus.Returned, request.ChangedByUserId, justification, cancellationToken);
            }

            var employee = await context.Users
                .AsNoTracking()
                .Where(user => user.Id == annualLeave.EmployeeId)
                .Select(user => new
                {
                    user.Email,
                    Name = !string.IsNullOrWhiteSpace(user.DisplayName) ? user.DisplayName : (user.Email ?? user.UserName ?? "Employee"),
                })
                .FirstOrDefaultAsync(cancellationToken);

            if (employee is null || string.IsNullOrWhiteSpace(employee.Email))
                return Result<Unit>.Success(Unit.Value);

            var hrName = await context.Users
                .AsNoTracking()
                .Where(user => user.Id == request.ChangedByUserId)
                .Select(user => !string.IsNullOrWhiteSpace(user.DisplayName) ? user.DisplayName : (user.Email ?? user.UserName ?? "HR"))
                .FirstOrDefaultAsync(cancellationToken) ?? "HR";

            var leaveName = leaveType?.Name ?? "leave";
            var body = NotificationEmail
                .To(employee.Name)
                .Sentence($"Your {leaveName} request was returned by {NotificationEmail.Plain(hrName)} with new dates: {Range(newStart, newEnd)}.")
                .Detail("Justification", justification)
                .Closing("Please log in, review the dates and resubmit the request.")
                .Build();

            await emailService.SendEmailAsync(
                employee.Email, "Your leave request was returned for changes", body.Html, body.Text, cancellationToken);

            return Result<Unit>.Success(Unit.Value);
        }

        private static string Range(DateTime start, DateTime end) =>
            start == end ? $"{start:dd MMM yyyy}" : $"{start:dd MMM yyyy} – {end:dd MMM yyyy}";
    }
}
