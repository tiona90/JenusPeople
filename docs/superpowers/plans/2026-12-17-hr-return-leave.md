# HR "Return" on a leave request — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** HR gets **Return · Approve · Reject** on a leave it can decide; Return narrows the dates with a justification and hands the request back to the employee, whose resubmission goes straight back to HR when it stays inside HR's dates and through the full approval otherwise.

**Architecture:** A new `AnnualLeaveStatus.Returned = 5`. A `ReturnAnnualLeave` MediatR command (`PATCH /api/annualleaves/{id}/return`) moves an HR-stage request there; `EditAnnualLeave` lets the owner edit a Returned row and derives its next status with `LeaveReturnRule`. The client mirrors the rules in `approval-stage.ts`.

**Tech Stack:** ASP.NET Core 10, EF Core, MediatR, xUnit; React 19 + TypeScript, MUI 7, React Query, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-17-hr-return-leave-design.md`

## Global Constraints

- `Returned = 5` is **appended** to `AnnualLeaveStatus`; no stored value changes. The column is an int — no migration (verify with `dotnet ef migrations has-pending-model-changes --project Persistence --startup-project API`).
- Only an HR Administrator returns, only inside their scope (same `ManagerAccessScopeResolver` test + department-less rule as `UpdateLeaveStatus`), never their own leave, and only while the stage is HR's: `AwaitingHrApproval`, or `Pending` where `!ApprovalStageRule.IsWithManager(type, Pending)`.
- HR's dates must lie **inside** the request's current dates (start ≥ stored start, end ≤ stored end, start ≤ end). That is what makes "inside HR's range → back to HR" safe: the manager already saw a superset.
- Justification required, max 500 chars.
- Return charges nothing, touches no balance, `ApprovedAt`/`ApprovedById` untouched (they are null in both source statuses).
- Returned is **open for the employee** (overlap checks, withdraw via `DeleteAnnualLeave`) but in **nobody's** approval queue, bell (`OpenOnly`) or pending-approvals digest. Client `isOpenStatus` stays Pending/AwaitingHrApproval — it drives HR queues.
- Nobody but the owner edits a Returned row; no status decision (approve/reject/cancel) applies to it.
- Button order on HR rows, as the user asked: **Return, Approve, Reject**.

## Review Focus

1. HR returns a request, then a Manager in the same department tries to approve it via `PATCH /status` → refused with `LeaveReturnRule.ReturnedToEmployeeMessage` (Task 1 test).
2. Employee resubmits with a **different leave type** but the same dates → not "inside", restarts approval (Task 3 test).
3. Employee files a new request overlapping a Returned one → refused by the overlap rule (Task 1 test).
4. HR's own department-less request is returned by HR themselves → refused `UpdateLeaveStatus.OwnLeaveMessage` (Task 2 test).
5. A Returned row on HR's All Leave page still shows (as decided/past, chip "Returned to employee") and offers no buttons (Task 5 test).

---

### Task 1: `Returned` status and the rule that guards it

**Files:**
- Modify: `Domain/AnnualLeave.cs` (enum)
- Create: `Application/AnnualLeaves/Commands/LeaveReturnRule.cs`
- Modify: `Application/AnnualLeaves/Commands/ApprovalStageRule.cs` (`Resolve`)
- Modify: `Application/AnnualLeaves/Commands/DeleteAnnualLeave.cs:61,74`
- Modify: `Application/AnnualLeaves/Commands/LeaveOverlapRule.cs:25`, `Application/AnnualLeaves/Validators/CreateAnnualLeaveRequestValidator.cs:75`, `Application/AnnualLeaves/Validators/EditAnnualLeaveRequestValidator.cs:106`
- Test: `Tests/WorkTrack.Tests/LeaveReturnRuleTests.cs`

**Interfaces — Produces:**
- `AnnualLeaveStatus.Returned = 5` (doc comment: HR sent it back with new dates; open for the employee, decided by nobody until resubmitted).
- `static class LeaveReturnRule` with
  - `const string ReturnedToEmployeeMessage = "This request was returned to the employee for changes; it waits for them to resubmit it."`
  - `const string NotWithHrMessage = "Only a request waiting on HR's decision can be returned."`
  - `const string OutsideRequestMessage = "The returned dates must lie within the dates requested."`
  - `const string JustificationRequiredMessage = "Please give a justification for returning the request."`
  - `static bool IsWithdrawable(AnnualLeaveStatus s)` → `ApprovalStageRule.IsOpen(s) || s == Returned`
  - `static bool StaysWithHr(int? returnedTypeId, DateTime returnedStart, DateTime returnedEnd, int? typeId, DateTime start, DateTime end)` → same type id and `start.Date >= returnedStart.Date && end.Date <= returnedEnd.Date`.
- `ApprovalStageRule.Resolve`: right after the same-status guard, `current == Returned` → `Outcome(null, LeaveReturnRule.ReturnedToEmployeeMessage)`.

- [ ] **Step 1: Write failing tests** in `LeaveReturnRuleTests` (reuse the `WorldAsync` shape from `LeaveSelfDecisionTests`):
  - `Resolve_refuses_every_decision_on_a_returned_request` — Theory over Approved/Rejected/Cancelled, both `isHrAdministrator` values: `Error == ReturnedToEmployeeMessage`.
  - `A_manager_cannot_approve_a_returned_request` — seed a Returned leave, `UpdateLeaveStatus` as the manager → failure with that message, status still Returned.
  - `StaysWithHr_inside_and_outside` — same type narrower → true; same dates other type → false; start one day earlier → false.
  - `The_employee_can_withdraw_a_returned_request` — `DeleteAnnualLeave` as the employee (not manager/admin) succeeds.
  - `A_new_request_overlapping_a_returned_one_is_refused` — `LeaveOverlapRule.OverlapsAsync` returns true for an overlapping candidate.
- [ ] **Step 2: Run, expect FAIL** — `dotnet test Tests/WorkTrack.Tests --filter "FullyQualifiedName~LeaveReturnRuleTests"` (if the build output is locked, see memory: `--artifacts-path`, `DOTNET_ROOT`).
- [ ] **Step 3: Implement** the enum value, `LeaveReturnRule`, the `Resolve` guard, `IsWithdrawable` in both `DeleteAnnualLeave` checks (update the employee comment), and `Returned` in the three overlap status lists.
- [ ] **Step 4: Run the new tests and `ApprovalStageRuleTests`, `LeaveDeletionTests`, `LeaveOverlapTests`** — all PASS.
- [ ] **Step 5: Commit** `feat(leave): add Returned status and its guard rule`.

---

### Task 2: HR returns a request

**Files:**
- Create: `Application/AnnualLeaves/DTOs/ReturnLeaveRequest.cs` — `DateTime StartDate`, `DateTime EndDate`, `string Comment`
- Create: `Application/AnnualLeaves/Commands/ReturnAnnualLeave.cs`
- Modify: `API/Controllers/AnnualLeavesController.cs` (after `UpdateLeaveStatus`, ~line 307)
- Test: `Tests/WorkTrack.Tests/ReturnAnnualLeaveTests.cs`

**Interfaces:**
- Consumes: `LeaveReturnRule` (Task 1), `ApprovalStageRule.IsWithManager`, `ManagerAccessScopeResolver.ResolveAsync`, `NotificationEmail`.
- Produces: `ReturnAnnualLeave.Command { string LeaveId; ReturnLeaveRequest Request; string ChangedByUserId; bool IsAdmin }` → `Result<Unit>`; endpoint `[HttpPatch("{id}/return")]`, policy `AnnualLeaveUpdate`, `IsAdmin = User.IsHrAdministrator()`, `NotifyForLeaveAsync(id)` on success.

Handler order: find leave → `!IsAdmin` → failure "Only an HR Administrator can return a leave request." → own leave → `UpdateLeaveStatus.OwnLeaveMessage` → scope (copy `UpdateLeaveStatus` lines 57–71) → stage (`AwaitingHrApproval`, or `Pending && !IsWithManager`) else `NotWithHrMessage` → blank comment → `JustificationRequiredMessage`; > 500 → failure → dates inside else `OutsideRequestMessage` → set dates, `Status = Returned` → history row (old → Returned, `ChangedByUserId` = HR) with comment `"Dates changed from {old:dd MMM yyyy}–{old:dd MMM yyyy} to {new}–{new}. {justification}"` (omit the first sentence when dates are unchanged) → save (catch `DbUpdateConcurrencyException` → `ConcurrencyError.Message`) → email the employee: subject `"Your leave request was returned for changes"`, sentence `"Your {type} request was returned by {HR name} with new dates: {range}."`, `.Detail("Justification", comment)`, closing `"Please log in, review the dates and resubmit the request."`. `TotalDays` is computed by the entity; nothing to recompute.

- [ ] **Step 1: Write failing tests:**
  - `Hr_returns_a_request_awaiting_hr_with_narrower_dates` — status Returned, dates stored, one history row Awaiting→Returned whose comment contains the justification, one email to the employee (`FakeEmailService`).
  - `Return_refuses_dates_outside_the_request` → `OutsideRequestMessage`.
  - `Return_requires_a_justification` → `JustificationRequiredMessage`.
  - `Return_refuses_a_request_still_with_the_manager` (Pending, manager type) → `NotWithHrMessage`.
  - `A_manager_cannot_return` (`IsAdmin=false`) → failure.
  - `Hr_cannot_return_their_own_leave` → `OwnLeaveMessage`.
  - `Hr_outside_their_departments_cannot_return` → failure, status unchanged.
  - `Return_leaves_the_balance_untouched` — `LeaveBalance` unchanged.
- [ ] **Step 2: Run, expect FAIL** (`--filter ReturnAnnualLeaveTests`).
- [ ] **Step 3: Implement** DTO, command, endpoint.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(leave): HR can return a leave request with new dates`.

---

### Task 3: The employee resubmits

**Files:**
- Create: `Application/AnnualLeaves/Commands/NewLeaveRequestNotification.cs` — the manager email extracted from `CreateAnnualLeave.cs:239-286`
- Modify: `Application/AnnualLeaves/Commands/CreateAnnualLeave.cs` (call it)
- Modify: `Application/AnnualLeaves/Commands/EditAnnualLeave.cs`
- Test: `Tests/WorkTrack.Tests/LeaveResubmitTests.cs`

**Interfaces:**
- Produces: `NewLeaveRequestNotification.SendAsync(AppDbContext context, IEmailService emailService, AnnualLeave leave, LeaveType leaveType, EmployeeProfile profile, bool resubmitted, CancellationToken ct)`; subject `"Resubmitted leave request from {name}"` when `resubmitted`, otherwise unchanged.
- Consumes: `LeaveReturnRule.StaysWithHr`, `ReturnedToEmployeeMessage` (Task 1), `ManagerAvailability.CheckAsync/Describe`, `ApprovalStageRule.InitialStatus`, `HrApprovalNotification.SendAsync`.

Changes in `EditAnnualLeave.Handle`:
- Before the `!actsAsAdmin` lock (line 69): `if (Status == Returned && EmployeeId != ChangedByUserId)` → `Conflict(ReturnedToEmployeeMessage)`.
- Capture `typeBeforeEdit = annualLeave.LeaveTypeId` beside the other "before" values.
- Where the status block runs (line 224), when `statusBeforeEdit == Returned` and the caller is the owner, ignore `request.AnnualLeave.Status` and derive: `StaysWithHr(...)` → `AwaitingHrApproval`; otherwise `InitialStatus(editedLeaveType, availability.AnyAvailable)` (availability via `ManagerAvailability.CheckAsync` when the type asks for the manager), and if that yields `Approved` (type reconfigured since) use `AwaitingHrApproval`. Write a history row Returned → new status, `ChangedByUserId` = employee, comment `"Resubmitted with the dates HR proposed."` / `"Resubmitted with changed dates; approval starts again."` (plus `ManagerAvailability.Describe` when rerouted).
- After commit: Pending → `NewLeaveRequestNotification.SendAsync(..., resubmitted: true)`; AwaitingHrApproval → the existing `HrApprovalNotification` branch (line 368) already fires since the status changed — confirm and pass `approvedByUserId: null`.
- The attachment-policy check (line 295) already covers a step into AwaitingHrApproval — keep.

- [ ] **Step 1: Write failing tests:**
  - `Resubmitting_hrs_dates_goes_straight_back_to_hr` — status AwaitingHrApproval, HR emailed, managers not.
  - `Resubmitting_narrower_dates_goes_back_to_hr`.
  - `Resubmitting_wider_dates_restarts_with_the_manager` — Pending, manager emailed with the "Resubmitted" subject.
  - `Resubmitting_on_another_type_restarts_approval`.
  - `Wider_dates_with_every_manager_away_go_to_hr` — manager on approved leave today → AwaitingHrApproval.
  - `A_manager_cannot_edit_a_returned_request_of_their_team` → `ReturnedToEmployeeMessage`.
  - `Create_still_emails_the_manager` — existing subject `"New leave request from …"` (guards the extraction).
- [ ] **Step 2: Run, expect FAIL** (`--filter LeaveResubmitTests`).
- [ ] **Step 3: Implement** the extraction, then the `EditAnnualLeave` changes.
- [ ] **Step 4: Run the new tests plus every `*Leave*Tests`** — PASS.
- [ ] **Step 5: Commit** `feat(leave): employee resubmits a returned request`.

---

### Task 4: Client rules, types and API

**Files:**
- Modify: `client/src/lib/types/annual-leave.ts` (add `'Returned'` to the union)
- Modify: `client/src/lib/approval-stage.ts`
- Modify: `client/src/lib/api/annual-leaves.ts`
- Test: `client/src/lib/approval-stage.test.ts`

**Interfaces — Produces:**
- `canReturn(leave: DecidableLeave, viewer: ApprovalViewer, type: ApprovalFlags | undefined): boolean` — HR only, not own, `AwaitingHrApproval`, or `Pending && !isWithManager`.
- `isReturned(status: AnnualLeaveStatus): boolean`.
- `resubmitDestination(returned: { leaveTypeId?: number | null; startDate: string; endDate: string }, edited: same): 'hr' | 'approval'` — mirror of `StaysWithHr`, comparing on the first ten characters.
- `statusChipLabel('Returned')` → `'Returned for changes'`; `statusPhrase('Returned')` → `'returned for changes'`.
- `returnLeave(id: string, body: { startDate: string; endDate: string; comment: string }): Promise<void>` → `PATCH /annualleaves/{id}/return`.

- [ ] **Step 1: Write failing tests** for `canReturn` (HR on AwaitingHr → true; manager → false; HR on own → false; HR on Pending manager type → false; HR on Pending HR-only type → true; Returned → false), `resubmitDestination` (same → 'hr'; narrower → 'hr'; wider → 'approval'; other type → 'approval'), the two labels, and that `isOpenStatus('Returned')` is false and `canDecide` on Returned is false.
- [ ] **Step 2: Run, expect FAIL** — `client/node_modules/.bin/vitest run src/lib/approval-stage.test.ts` (from `client/`).
- [ ] **Step 3: Implement**, then run `npx tsc -b` from `client/` and fix every `Record<AnnualLeaveStatus, …>` the new union member breaks (e.g. `StatusBadge` in `MyLeavePage.tsx`, the status chip map in `AllLeaveAdminPage.tsx`) with a "Returned for changes" entry in the warning colour.
- [ ] **Step 4: Run tests and `tsc -b`** — PASS, no type errors.
- [ ] **Step 5: Commit** `feat(client): approval-stage mirror for returned leave`.

---

### Task 5: HR's Return button and dialog

**Files:**
- Create: `client/src/components/annual-leave/ReturnLeaveDialog.tsx`
- Modify: `client/src/components/annual-leave/AllLeaveAdminPage.tsx` (row actions ~1324–1340, dialogs ~848)
- Modify: `client/src/components/annual-leave/DashboardHome.tsx` (`ApprovalQueueCard`/`ApprovalQueueRow` ~1896–2016, `HrDashboard` ~960–1100)
- Test: `client/src/components/annual-leave/ReturnLeaveDialog.test.tsx`, additions to `AllLeaveAdminPage.test.tsx` and `HrDashboard.test.tsx`

**Interfaces:**
- Consumes: `canReturn`, `returnLeave` (Task 4).
- Produces: `ReturnLeaveDialog({ leave: AnnualLeave | null; onClose: () => void; onReturned?: () => void })` — From/To date inputs pre-filled with the leave's dates (`min`/`max` the request's own dates), a working-days line (weekdays between, same count `AnnualLeaveForm.requestedDays` uses), a required Justification (500 max, counter), Confirm button `"Return to employee"` / busy `"Returning…"`. Client-side errors mirror the server's three messages verbatim; API errors via `getApiErrorMessage`. On success invalidate `['annualLeaves']` and close.
- `ApprovalQueueCard`/`ApprovalQueueRow` gain optional `onReturn?: (item: QueueItem) => void`; only `HrDashboard` passes it, and only for leave items where `canReturn` holds.

- [ ] **Step 1: Write failing tests:**
  - Dialog: confirm disabled with empty justification; end before start shows the error; submits `returnLeave(id, { startDate, endDate, comment })` with edited values.
  - All Leave as HR on an AwaitingHr row: buttons read `Return`, `Approve`, `Reject` in that order; clicking Return opens the dialog.
  - All Leave as HR: a Returned row renders with "Returned for changes" and no Return/Approve/Reject.
  - HR dashboard queue: a leave item shows Return; a timesheet item does not.
- [ ] **Step 2: Run, expect FAIL** (vitest on those three files).
- [ ] **Step 3: Implement**; on HR rows render Return (ghost), Approve (success), Reject (danger) in that order; manager rows keep their order.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(client): HR Return button on leave queues`.

---

### Task 6: The employee's Resubmit

**Files:**
- Modify: `client/src/components/annual-leave/MyLeavePage.tsx` (pending section filter ~515, `LeaveCard` actions ~1079, `FeedbackBox` ~1112, tab counts ~159–170)
- Modify: `client/src/components/annual-leave/AnnualLeaveForm.tsx` (title/description/submit label ~381–391)
- Test: additions to `MyLeavePage.test.tsx`

**Interfaces:** Consumes `isReturned`, `resubmitDestination`, `statusChipLabel` (Task 4).

- A Returned leave sits in the "Awaiting decision" section and counts under the Pending tab (`isOpenStatus(s) || isReturned(s)` in those two places only).
- `FeedbackBox` for Returned: warning style, `"Returned by {name}:"` + the history comment.
- `LeaveCard`: a **Resubmit** button (primary) where Edit would be; Cancel still offered (withdraw).
- `AnnualLeaveForm` with `leave.status === 'Returned'`: title `"Resubmit Leave Request"`, submit `"Resubmit"`, and a line under the dates from `resubmitDestination(leave, current values)`: `'hr'` → "Goes straight back to HR."; `'approval'` → "Dates changed beyond HR's — approval starts again with your manager."

- [ ] **Step 1: Write failing tests:** a Returned leave shows the justification and a Resubmit button; clicking it opens the form titled "Resubmit Leave Request" with HR's dates; widening the end date switches the hint to the "approval starts again" text.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS**; then `npm run lint` and `npx tsc -b` in `client/`.
- [ ] **Step 5: Commit** `feat(client): employee resubmits a returned leave`.

---

### Task 7: Document and verify

**Files:** Modify `CLAUDE.md` (a short **HR can return a request** paragraph after "Approval can take two stages"; add `Returned` to the status-enum line).

- [ ] **Step 1:** Write the paragraph: the status, who may return, the inside-the-dates rule, where a resubmission goes, that it is open for the employee but in no queue; name `LeaveReturnRule`, `ReturnAnnualLeave`, `canReturn`/`resubmitDestination` and the test files.
- [ ] **Step 2:** `dotnet build` and `dotnet test` (full) — PASS; `dotnet ef migrations has-pending-model-changes --project Persistence --startup-project API` — no changes.
- [ ] **Step 3:** Client tests per directory (`src/lib`, `src/components/annual-leave`, `src/components/layout`) — full run OOMs and lies about the exit code.
- [ ] **Step 4: Commit** `docs: HR return on leave requests`.
