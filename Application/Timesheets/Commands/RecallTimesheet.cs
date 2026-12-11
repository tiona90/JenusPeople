using Application.Core;
using Domain;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Timesheets.Commands;

/// <summary>
/// The employee takes their own submission back before anybody has decided it — the
/// timesheet counterpart of withdrawing an open leave request. The case it exists for
/// is weekend work: the deadline is Friday, so the week goes in before Saturday's
/// deployment has happened, and a submitted sheet takes no more hours
/// (<see cref="Support.TimesheetAccess.IsEditable"/>). Recalling it hands the editor
/// back; resubmitting sends it through the ordinary review again.
///
/// A Submitted sheet returns to Draft and a Resubmitted one to Rejected, so the second
/// submission is still read as a resubmission and the rejection that preceded it is not
/// lost. An Approved sheet is recalled only when the approval was the submitter's own
/// self-certification (<see cref="Support.TimesheetReviewRule.SelfCertifiedComment"/>):
/// nobody else signed off, so nothing is being taken back from a reviewer. An approval
/// somebody else gave is HR's to take back (<see cref="ReopenTimesheet"/>), with a reason.
///
/// Only the owner may recall; nobody is emailed — the reviewer's queue and bell drop the
/// row through the SignalR refresh, and the resubmission emails them again.
/// </summary>
public class RecallTimesheet
{
    public const string NotOwnMessage = "You can only recall your own timesheet.";
    public const string NotRecallableMessage = "Only a timesheet that is still waiting for review can be recalled. Ask HR to reopen an approved one.";
    public const string RecalledComment = "Recalled by the employee to make changes.";

    public class Command : IRequest<Result<Unit>>
    {
        public required string Id { get; set; }
        public required string RequestingUserId { get; set; }
    }

    public class Handler(AppDbContext context) : IRequestHandler<Command, Result<Unit>>
    {
        public async Task<Result<Unit>> Handle(Command request, CancellationToken cancellationToken)
        {
            var timesheet = await context.Timesheets
                .Include(t => t.Employee)
                .FirstOrDefaultAsync(t => t.Id == request.Id, cancellationToken);
            if (timesheet is null)
                return Result<Unit>.Failure("Timesheet not found.");

            if (timesheet.Employee?.UserId != request.RequestingUserId)
                return Result<Unit>.Forbidden(NotOwnMessage);

            var from = timesheet.Status;
            TimesheetStatus to;
            switch (from)
            {
                case TimesheetStatus.Submitted:
                    to = TimesheetStatus.Draft;
                    break;
                case TimesheetStatus.Resubmitted:
                    to = TimesheetStatus.Rejected;
                    break;
                case TimesheetStatus.Approved when timesheet.ApproverId == request.RequestingUserId:
                    // Self-certified on submission: the history row says whether it came
                    // from Submitted or Resubmitted, and the recall undoes both steps.
                    var certified = await context.TimesheetStatusHistories
                        .Where(h => h.TimesheetId == timesheet.Id && h.ToStatus == (int)TimesheetStatus.Approved)
                        .OrderByDescending(h => h.ChangedAt)
                        .FirstOrDefaultAsync(cancellationToken);
                    if (certified?.Comment != Support.TimesheetReviewRule.SelfCertifiedComment)
                        return Result<Unit>.Conflict(NotRecallableMessage);
                    to = certified.FromStatus == (int)TimesheetStatus.Resubmitted
                        ? TimesheetStatus.Rejected
                        : TimesheetStatus.Draft;
                    timesheet.ApprovedAt = null;
                    timesheet.ApproverId = null;
                    break;
                default:
                    return Result<Unit>.Conflict(NotRecallableMessage);
            }

            timesheet.Status = to;
            timesheet.SubmittedAt = null;
            context.TimesheetStatusHistories.Add(new TimesheetStatusHistory
            {
                TimesheetId = timesheet.Id,
                ChangedByUserId = request.RequestingUserId,
                FromStatus = (int)from,
                ToStatus = (int)to,
                Comment = RecalledComment,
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

            return Result<Unit>.Success(Unit.Value);
        }
    }
}
