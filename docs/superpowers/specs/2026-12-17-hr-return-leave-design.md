# HR "Return" on a leave request — design

## Intent

An HR Administrator deciding a leave request can today only Approve or Reject it.
When the request is nearly right — e.g. a manager's leave is one day over her
balance — rejecting forces the employee to file from scratch. HR wants a third
action, **Return**: change the From/To dates, write a justification, and send it
back to the applicant to resubmit.

## Goals

- HR sees **Return · Approve · Reject** wherever they can Approve a leave
  (Leave Management and the HR dashboard queue).
- Return lets HR set new dates and requires a justification.
- The applicant sees why it came back and resubmits with one action.
- Resubmitting HR's dates (or a narrower range) goes straight back to HR.

## Non-goals / anti-goals

- No change for Managers — Return is HR's.
- Return charges nothing; balance and per-child checks stay at approval.
- A resubmission must never put dates in front of HR that the manager never saw
  without the manager stage running again.

## Approaches considered

1. **Always back to HR on resubmit** — quickest, but the employee could widen the
   dates past what the manager approved.
2. **Always restart the full approval** — safe, but punishes the common case of
   simply accepting HR's dates.
3. **New `Returned` status; the dates decide** (chosen): inside HR's returned
   range → `AwaitingHrApproval`; outside it → `ApprovalStageRule.InitialStatus`
   as on filing.

## Design

**Status.** `AnnualLeaveStatus.Returned = 5`, appended. Open like Pending
(overlaps, the employee's withdraw via `DeleteAnnualLeave`, `isOpenStatus`), but
in nobody's approval queue or bell. No new columns: the row itself holds HR's
dates, which is what a resubmission is compared against.

**Return (server).** `ReturnAnnualLeave` command, `PATCH /api/annualleaves/{id}/return`
with `{ startDate, endDate, comment }`. Allowed only to an HR Administrator who
could Approve the row right now (in scope, the stage is HR's — `AwaitingHrApproval`,
or a Pending row on a type without the manager stage), never on their own leave.
Comment required (≤ 500). HR's dates must lie **inside** the request's current
dates — that is what keeps "inside HR's range → back to HR" from putting dates in
front of HR the manager never saw, and a narrower range cannot newly break the half
day, maximum, overlap or year-boundary rules, so none is re-run. `TotalDays` is
computed by the entity. Sets `Returned`, writes a history
row (old status → Returned) whose comment names the old and new dates plus the
justification, emails the employee, fans out a `leave` notification.

**Resubmit (server).** `EditAnnualLeave` lets the owner edit a `Returned` row. When
the owner saves one, the status is derived, not taken from the payload: dates
within the stored (HR's) range → `AwaitingHrApproval` and `HrApprovalNotification`
fires; otherwise → `InitialStatus` with manager availability, as `CreateAnnualLeave`
does. A history row records the step. All create/edit rules run as usual.

**Client.** `approval-stage.ts`: `canReturn` mirror; `isOpenStatus` includes
Returned. `ReturnLeaveDialog` (From/To, working-day count, justification).
All Leave + HR dashboard rows: Return before Approve and Reject. My Leave:
"Returned by HR" chip + justification banner and a **Resubmit** button opening
the edit form with a note on where it will go.

## Left to the builder

Exact wording of messages/emails, dialog layout, test file placement.
