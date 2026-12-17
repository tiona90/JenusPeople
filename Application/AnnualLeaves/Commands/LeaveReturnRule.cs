using Domain;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.AnnualLeaves.Commands;

/// <summary>
/// A Manager or an HR Administrator can return a request at their own stage —
/// narrower dates plus a justification — to the employee, instead of rejecting it
/// outright (e.g. a request one day over the balance). A resubmission goes back to
/// whoever returned it (<see cref="ReturnedAtHrStage"/>). While <see cref="AnnualLeaveStatus.Returned"/>
/// nobody decides it; the employee resubmits or withdraws.
/// <c>client/src/lib/approval-stage.ts</c> mirrors it (<c>canReturn</c>,
/// <c>resubmitDestination</c>) — keep the two in step.
/// </summary>
public static class LeaveReturnRule
{
    public const string ReturnedToEmployeeMessage =
        "This request was returned to the employee for changes; it waits for them to resubmit it.";

    public const string UseReturnMessage =
        "A request is sent back to the employee with Return, which sets its dates and justification; it cannot be put into 'Returned' directly.";

    public const string NotWithHrMessage = "Only a request waiting on HR's decision can be returned.";

    public const string OutsideRequestMessage = "The returned dates must lie within the dates requested.";

    public const string JustificationRequiredMessage = "Please give a justification for returning the request.";

    /// <summary>What the employee may still withdraw: an open request, or one HR returned to them.</summary>
    public static bool IsWithdrawable(AnnualLeaveStatus status) =>
        ApprovalStageRule.IsOpen(status) || status == AnnualLeaveStatus.Returned;

    /// <summary>
    /// Whether a resubmission goes straight back to HR: the same leave type, the
    /// same child (on a per-child type the manager approved one child's ledger, not
    /// another's — no child on either side is the same), and dates inside the ones
    /// HR returned. HR only ever narrows the request (see
    /// <see cref="OutsideRequestMessage"/>), so anything inside HR's dates is inside
    /// what the manager already approved. Anything else starts approval again.
    /// </summary>
    public static bool StaysWithHr(
        int? returnedTypeId, string? returnedChildId, DateTime returnedStart, DateTime returnedEnd,
        int? typeId, string? childId, DateTime start, DateTime end) =>
        returnedTypeId == typeId
        && string.Equals(NullIfBlank(returnedChildId), NullIfBlank(childId), StringComparison.Ordinal)
        && start.Date >= returnedStart.Date
        && end.Date <= returnedEnd.Date;

    /// <summary>History comment on a resubmission of a request the manager returned.</summary>
    public const string BackToManagerComment = "Resubmitted after the manager returned it; back with the manager.";

    /// <summary>
    /// Whether HR (rather than the manager) returned the request, read from the
    /// status it was returned from — the Returned history row's <c>OldStatus</c>:
    /// the HR stage, or a Pending row on a type with no manager stage, which only
    /// HR could decide. A request with no such row predates managers returning
    /// anything, so HR returned it. <c>client/src/lib/approval-stage.ts</c>
    /// mirrors it (<c>returnedStage</c>).
    /// </summary>
    public static bool ReturnedAtHrStage(AnnualLeaveStatus? statusWhenReturned, LeaveType? leaveTypeWhenReturned) =>
        statusWhenReturned is null
        || statusWhenReturned == AnnualLeaveStatus.AwaitingHrApproval
        || (statusWhenReturned == AnnualLeaveStatus.Pending
            && !ApprovalStageRule.IsWithManager(leaveTypeWhenReturned, AnnualLeaveStatus.Pending));

    /// <summary>
    /// The status a returned request was returned from: the newest Returned
    /// history row's <c>OldStatus</c>, or null when there is none.
    /// </summary>
    public static Task<AnnualLeaveStatus?> StatusWhenReturnedAsync(
        AppDbContext context, string leaveId, CancellationToken cancellationToken) =>
        context.LeaveStatusHistories
            .AsNoTracking()
            .Where(h => h.AnnualLeaveId == leaveId && h.NewStatus == AnnualLeaveStatus.Returned)
            .OrderByDescending(h => h.ChangedAt)
            .Select(h => h.OldStatus)
            .FirstOrDefaultAsync(cancellationToken);

    private static string? NullIfBlank(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value;
}
