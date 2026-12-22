# HR Assistant Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Assistant chat page for the HR Administrator that answers seven known questions from WorkTrack's own data, scoped to their departments, with no AI model.

**Architecture:** `POST /api/assistant/ask` → `AskAssistant` MediatR query → pure `IntentMatcher` picks one of seven `IAssistantIntent`s → the intent calls the **existing** scoped queries through `ISender` (or a helper they share) and returns an `AssistantAnswer` (sentence + linked items). The matcher is the seam a Claude model replaces later; the intents become its tools. React page renders the chat.

**Tech Stack:** ASP.NET Core 10, MediatR, EF Core, FluentValidation, xUnit; React 19 + TypeScript, MUI, React Query, react-router, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-hr-assistant-design.md`

## Global Constraints

- No AI model, no external call, no new NuGet/npm package.
- v1 endpoint and route are **HR Administrator only** (`AppRoles.HrAdministrator` / `'HR Administrator'`).
- Every answer is scoped like the HR pages: `ManagerAccessScopeResolver` departments plus department-less rows where the underlying query already includes them. **An empty department set means nothing, never everyone.**
- "Today" is the org-local date: `WorkingWeek.TodayLocal(settings, nowUtc)`. "Next week" is the Monday–Sunday after the week containing that date.
- Links are client routes: `/leave-management`, `/timesheets-management`, `/attendance-management` (or `null`).
- Message: required, trimmed, at most **500** characters.
- Exclusions follow the HR dashboard: pending approvals leave out the caller's own leave (`AnnualLeaveDto.EmployeeId == caller user id`) and own timesheet (`TimesheetDto.EmployeeId == caller profile id`); balance answers skip profiles with `DepartmentId == null`.
- `GetCompanyAttendance`'s existing `Issues` output must not change (existing tests unchanged and passing); `late-submissions` and the daily report must behave exactly as before.
- Handlers inject `AppDbContext`; no repository layer. Business errors are `Result<T>`, never exceptions.
- Running tests (see memory notes): `DOTNET_EnableWriteXorExecute=0 DOTNET_ROOT="C:\Program Files\dotnet" dotnet test Tests/WorkTrack.Tests --artifacts-path ../wt-artifacts --filter <Name>`; client: `client/node_modules/.bin/vitest run <path>` from `client/` (never bare `npx vitest`; never the whole suite in one run).

## Review Focus

1. **HR Administrator with no departments assigned** → every intent answers "nothing in your departments" (no rows), never the whole company. Pinned in Tasks 1, 4, 5, 6.
2. **Weekend or public holiday** → `attendance-issues` lists no "not checked in" people (the dashboard's `reportAbsences` gate). Pinned in Task 2.
3. **Accented or differently-cased names** ("maria", "María Ioannou") → `person-balance` finds the person. Pinned in Task 5.
4. **Punctuation-only, emoji or mixed-intent text** ("???", "👋") → `unknown` with suggestions; the matcher never throws. Pinned in Task 3.
5. **Blank or 501-character message** → 400 from validation; the page shows an error bubble and stays usable. Pinned in Tasks 3 and 8.

---

### Task 1: Shared "who owes last week's timesheet" helper

Move the rule out of `ReminderDispatcher` so the assistant and the reminder read one copy.

**Files:**
- Create: `Application/Timesheets/Support/TimesheetDeadline.cs`
- Create: `Application/Timesheets/Support/OwedTimesheets.cs`
- Modify: `Application/Reminders/ReminderDispatcher.cs` (`LateSubmissionsAsync` ~L291–359, daily report ~L892–902, remove `LatestTimesheetWeekPastDeadline`/`WeekStartOf`/`TimesheetDeadlineUtc`/`WeekTokensMondayFirst` ~L1040–1067)
- Test: `Tests/WorkTrack.Tests/Assistant/OwedTimesheetsTests.cs`

**Interfaces:**
- Produces:
  - `public static class TimesheetDeadline { public static DateOnly LatestWeekPastDeadline(AppSettings settings, DateTime nowUtc); }` — body moved verbatim from `ReminderDispatcher.LatestTimesheetWeekPastDeadline` with its two private helpers.
  - `public sealed record OwedTimesheet(string ProfileId, string UserId, string DisplayName, string? Email, string? DepartmentName, IReadOnlyList<TimesheetStatus> Statuses);` — `Statuses` empty = not started.
  - `public static class OwedTimesheets { public static Task<List<OwedTimesheet>> LoadAsync(AppDbContext context, DateOnly weekStart, IReadOnlyCollection<int>? departmentIds, CancellationToken ct); }` — population exactly as today's reminder (`AttendanceDay.ExcludeAdmins`, `User.IsActive`, joined by week end) **minus the email filter**; `departmentIds == null` = everyone, otherwise `p.DepartmentId` in the set (empty set → empty list); returns only people with no Submitted/Approved/Resubmitted sheet for the week.

- [ ] **Step 1: Write the failing tests** in `OwedTimesheetsTests`:
  - `Lists_people_with_no_submitted_sheet_for_the_week` — A (no sheet), B (Draft), C (Submitted), D (Rejected) in Dept 1 → `[A, B, D]`, B's `Statuses == [Draft]`, A's empty.
  - `Scopes_to_the_given_departments` — people in Dept 1 and 2, `departmentIds = [1]` → only Dept 1.
  - `An_empty_department_set_returns_nobody` — `departmentIds = []` → empty.
  - `Leaves_out_administrators_inactive_users_and_later_joiners` — HR admin, deactivated user, `EmploymentStartDate` after week end → none listed.
  - `Latest_week_past_deadline_is_last_week_midweek_and_this_week_after_friday_18` — `TimesheetDeadline.LatestWeekPastDeadline(new AppSettings(), Wed 2026-12-16 10:00Z) == 2026-12-07`; at `Fri 2026-12-18 18:01Z` → `2026-12-14`.
- [ ] **Step 2: Run** `--filter OwedTimesheetsTests` → FAIL (types missing).
- [ ] **Step 3: Implement** both helpers; switch `LateSubmissionsAsync` to `OwedTimesheets.LoadAsync(context, weekStart, null, ct)` then filter non-empty `Email` and map `Statuses` through the existing `TimesheetWeekState`; switch the daily report to `TimesheetDeadline.LatestWeekPastDeadline`.
- [ ] **Step 4: Run** `--filter "OwedTimesheetsTests|LateSubmissionsReminderTests|DailyAttendanceReportTests"` → all PASS.
- [ ] **Step 5: Commit** `refactor(timesheets): share the owed-timesheet rule between reminder and assistant`

---

### Task 2: Per-person attendance issues on the company attendance query

**Files:**
- Modify: `Application/Attendance/DTOs/AttendanceDtos.cs` (beside `IssueDto` ~L164, `CompanyAttendanceDto` ~L190)
- Modify: `Application/Attendance/Queries/GetCompanyAttendance.cs` (`Handle` L118–130, `BuildIssues` L328–445)
- Test: `Tests/WorkTrack.Tests/Assistant/CompanyAttendanceIssuePeopleTests.cs`

**Interfaces:**
- Produces:
  - `public sealed record AttendanceIssuePersonDto(string ProfileId, string UserId, string EmployeeName, string DepartmentName, string Kind, DateTime? CheckInAt, int? Minutes);` — `Kind` ∈ `"not-checked-in"`, `"late"` (`Minutes` = minutes late), `"over-break"` (`Minutes` = minutes over).
  - On `CompanyAttendanceDto`: `public List<AttendanceIssuePersonDto> IssuePeople { get; init; } = [];` (an init property, not a positional parameter, so no existing constructor call changes).
- Rules: not-checked-in = not on leave and no events today, **only when `reportAbsences`**; late = same test as `BuildIssues` §2; over-break = same as §3. Order: not-checked-in, late, over-break; by name within each.
- `BuildIssues` builds `lateNames` and `overBreak` strings **from `IssuePeople`** rather than its own loops; sentences byte-for-byte unchanged. The per-department "not checked in" sentences stay computed from `dept.Out` as today.

- [ ] **Step 1: Write the failing tests** (pass `NowUtc`; seed `AppSettings` with `WorkingHoursStart = "09:00"`, `TimeZoneId = "UTC"`, Mon–Fri week):
  - `Lists_each_late_not_checked_in_and_over_break_person` — Monday 2026-12-21 11:00Z: Late (check-in 09:40 → `Minutes == 40`), Absent (no events), OverBreak (break allowance 60, a 90-min break → `Minutes == 30`), OnLeave (approved leave, no events) → three rows in kind order; OnLeave absent.
  - `No_not_checked_in_rows_on_a_saturday` — same seed, `NowUtc` Saturday 2026-12-19 11:00Z → no `"not-checked-in"` row.
  - `Scoped_to_the_callers_departments` — HR assigned Dept 1, absentee in Dept 2, `ScopeToCaller = true` → no row for them.
  - `Issues_sentences_are_unchanged` — for the Monday seed, assert the late issue's text equals `"1 late check-in"` and its detail equals `"Late ({Dept}) · 40 min late"`.
- [ ] **Step 2: Run** `--filter CompanyAttendanceIssuePeopleTests` → FAIL.
- [ ] **Step 3: Implement** the DTO, a private `BuildIssuePeople(...)` in the handler, set `IssuePeople` on the result, and rewrite `BuildIssues` §2/§3 to read from it.
- [ ] **Step 4: Run** `--filter "CompanyAttendance|AttendanceBreakAllowance|AttendanceExcludesAdmins"` → all PASS.
- [ ] **Step 5: Commit** `feat(attendance): per-person issue list on the company attendance query`

---

### Task 3: Assistant core — contracts, matcher, ask query, validator

**Files:**
- Create: `Application/Assistant/AssistantContracts.cs`
- Create: `Application/Assistant/IntentMatcher.cs`
- Create: `Application/Assistant/AskAssistant.cs` (Query, Validator, Handler)
- Create: `Application/Assistant/GetAssistantSuggestions.cs`
- Create: `Application/Assistant/AssistantRegistration.cs`
- Test: `Tests/WorkTrack.Tests/Assistant/IntentMatcherTests.cs`, `Tests/WorkTrack.Tests/Assistant/AssistantTestHost.cs`, `Tests/WorkTrack.Tests/Assistant/AskAssistantTests.cs`

**Interfaces:**
- Produces (namespace `Application.Assistant`):
  - `public sealed record AssistantItem(string Title, string? Subtitle, string? Link);`
  - `public sealed record AssistantAnswer(string Intent, string Text, List<AssistantItem> Items, List<string> Suggestions);`
  - `public sealed record AssistantCaller(string UserId, string? ProfileId, DateTime NowUtc);`
  - `public sealed record IntentDefinition(string Id, string Description, string Suggestion, IReadOnlyList<string> Keywords, bool TakesPersonName);` — `Keywords` are written already normalised. `Description` is what a future model tool description would say.
  - `public interface IAssistantIntent { IntentDefinition Definition { get; } Task<AssistantAnswer> RunAsync(AssistantCaller caller, string? argument, CancellationToken ct); }`
  - `public sealed record IntentMatch(string IntentId, string? Argument);`
  - `public static class IntentMatcher { public static string Normalise(string text); public static IntentMatch? Match(string message, IReadOnlyList<IntentDefinition> definitions); }`
    - `Normalise`: lower-case, strip diacritics (FormD, drop non-spacing marks), delete `'` and `’`, every other non-letter/digit → space, collapse spaces, trim.
    - `Match`: score each definition = sum over keywords contained in the normalised message (as whole-word phrases) of the keyword's word count; highest score wins, ties go to list order; score 0 → `null`. For a `TakesPersonName` winner, extract the name with the patterns `how many days does (.+) have`, `(.+) days left` preceded by `does`, `balance (?:for|of) (.+)`, `(.+?)s? balance` — the builder may add patterns; strip a trailing `left`/`remaining`.
  - `AskAssistant.Query : IRequest<Result<AssistantAnswer>> { string Message; string RequestingUserId; DateTime? NowUtc; }`; `Validator`: `Message` not empty after trim, max 500.
  - `AskAssistant.Handler(AppDbContext context, IEnumerable<IAssistantIntent> intents)` — resolves the caller's profile id, matches, runs the intent; on no match returns `AssistantAnswer("unknown", "I can't answer that yet. I can tell you:", [], <all suggestions>)`. Every answer's `Suggestions` = all suggestions (the chips).
  - `GetAssistantSuggestions.Query : IRequest<Result<List<string>>>`; handler returns `intents.Select(i => i.Definition.Suggestion)` in registration order.
  - `public static class AssistantRegistration { public static IServiceCollection AddAssistantIntents(this IServiceCollection services); }` — registers every intent as scoped `IAssistantIntent` in this order: pending-approvals, away-today, away-next-week, low-balances, attendance-issues, timesheets-missing, person-balance. (Tasks 4–6 add their lines.)
  - Test host: `AssistantTestHost.Create(AppDbContext db) → IServiceProvider` — `ServiceCollection` with `db` as `AppDbContext`, the AutoMapper `MappingProfiles` mapper (as `ApprovalStageHandlerTests.Mapper()`), `AddMediatR(cfg => cfg.RegisterServicesFromAssemblyContaining<AskAssistant>())`, `AddAssistantIntents()`, plus any service the called handlers' constructors need. Also `AssistantTestHost.AskAsync(IServiceProvider sp, string userId, string message, DateTime nowUtc) → Task<AssistantAnswer>`.

- [ ] **Step 1: Write the failing `IntentMatcherTests`** using seven stub `IntentDefinition`s with the real keyword lists (define the lists as `public static readonly IntentDefinition Definition` on each intent class later; for this task declare them in a `static class HrIntentDefinitions` in `Application/Assistant/HrIntentDefinitions.cs` that the intents reuse). Theory table (message → id, argument):
  - "What's waiting for my approval?" → pending-approvals
  - "pending approvals" → pending-approvals
  - "Who's away today?" → away-today
  - "who is on leave" → away-today
  - "Who's away next week?" → away-next-week
  - "whose leave balance is low" → low-balances
  - "who is running out of leave" → low-balances
  - "who's late today" → attendance-issues
  - "who hasn't checked in" → attendance-issues
  - "missing timesheets" → timesheets-missing
  - "who hasn't submitted their timesheet" → timesheets-missing
  - "How many days does Maria have left?" → person-balance, "maria"
  - "balance for Nikos Papadopoulos" → person-balance, "nikos papadopoulos"
  - "María's balance" → person-balance, "maria"
  - "???" → null; "👋" → null; "" → null; "what's the weather" → null
  - `Normalise("Who’s  AWAY, María?") == "whos away maria"`
- [ ] **Step 2: Run** `--filter IntentMatcherTests` → FAIL.
- [ ] **Step 3: Implement** contracts, `HrIntentDefinitions`, `IntentMatcher`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Write failing `AskAssistantTests`** (register one fake intent in the host for these): `Unrecognised_text_answers_unknown_with_every_suggestion`; `Blank_message_is_refused_by_the_validator` (validator directly: `""`, `"   "`, 501 chars invalid; 500 valid); `Suggestions_are_listed_in_registration_order`.
- [ ] **Step 6: Implement** `AskAssistant`, `GetAssistantSuggestions`, `AssistantRegistration`; run `--filter "IntentMatcherTests|AskAssistantTests"` → PASS.
- [ ] **Step 7: Commit** `feat(assistant): intent matcher and ask query`

---

### Task 4: Leave intents — pending approvals, away today, away next week

**Files:**
- Create: `Application/Assistant/Intents/PendingApprovalsIntent.cs`, `AwayTodayIntent.cs`, `AwayNextWeekIntent.cs`, `Application/Assistant/Intents/HrAwayList.cs` (shared by the two away intents)
- Modify: `Application/Assistant/AssistantRegistration.cs`
- Test: `Tests/WorkTrack.Tests/Assistant/LeaveIntentTests.cs`

**Interfaces:**
- Consumes: `IAssistantIntent`, `AssistantCaller`, `HrIntentDefinitions` (Task 3).
- Each intent: constructor `(AppDbContext context, ISender sender)`. They read lists via `sender.Send(new GetAnnualLeaveList.Query { RequestingUserId, IsManager = true, IsHrAdministrator = true, OpenOnly = <as below> })` and `GetTimesheetList.Query { RequestingUserId, IsManager = true, IsHrAdministrator = true, OpenOnly = true }` — the HR controller's flags.
- `pending-approvals`: open leave where `EmployeeId != caller.UserId` and `!ApprovalStageRule.IsWithManager(leaveType, status)` (leave types loaded from `context.LeaveTypes` by id; status parsed from the DTO's string), plus open timesheets where `!AwaitingManager && EmployeeId != caller.ProfileId`. Items: leave → Title `EmployeeName`, Subtitle `"Leave · {start:ddd d MMM}–{end:ddd d MMM} · {TotalDays} days"`, Link `/leave-management`; timesheet → Subtitle `"Timesheet · week of {PeriodStart:d MMM}"`, Link `/timesheets-management`. Oldest first. Text `"{n} waiting for you"` / `"Nothing is waiting for you."`.
- `away-today` / `away-next-week`: `OpenOnly = false`, `Status == "Approved"`, overlapping the window by calendar date (`StartDate.Date <= windowEnd && EndDate.Date >= windowStart`). One item per leave: Title `EmployeeName`, Subtitle `"{DepartmentName} · {start:ddd d MMM} – {end:ddd d MMM}"`, Link `/leave-management`. Text `"{n} away today"` / `"Nobody is away today."` (and "next week" variants).

- [ ] **Step 1: Write failing tests.** World like `ApprovalStageHandlerTests.WorldAsync` with Dept 1 (HR assigned) and Dept 2 (not assigned), `AppSettings { TimeZoneId = "UTC" }`, `nowUtc = 2026-12-22T10:00Z` (Tuesday):
  - `Pending_lists_hr_stage_leave_and_hr_timesheets_only` — AwaitingHrApproval leave in Dept 1 ✓; Pending on a manager-stage type ✗; HR's own AwaitingHrApproval leave ✗; Dept 2 AwaitingHrApproval ✗; Submitted timesheet with no manager in Dept 1 ✓ (`AwaitingManager` false); → 2 items, links as above.
  - `Away_today_lists_approved_leave_covering_today` — approved 21–23 Dec ✓, approved 28 Dec ✗, pending today ✗, Dept 2 ✗.
  - `Away_next_week_covers_monday_to_sunday_after_this_week` — approved 27 Dec (Sun) ✗, 28 Dec ✓, 3 Jan (Sun) ✓, 4 Jan ✗.
  - `Hr_with_no_departments_sees_nothing` — remove the `UserDepartment` row; all three intents → zero items except department-less leave rows (none seeded).
- [ ] **Step 2: Run** `--filter LeaveIntentTests` → FAIL.
- [ ] **Step 3: Implement** the three intents and register them.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(assistant): leave intents for HR`

---

### Task 5: Balance intents — low balances, one person's balance

**Files:**
- Create: `Application/Assistant/Support/BalanceWatch.cs`
- Create: `Application/Assistant/Intents/LowBalancesIntent.cs`, `PersonBalanceIntent.cs`
- Modify: `Application/Assistant/AssistantRegistration.cs`
- Test: `Tests/WorkTrack.Tests/Assistant/BalanceWatchTests.cs`, `Tests/WorkTrack.Tests/Assistant/BalanceIntentTests.cs`

**Interfaces:**
- Produces: `public sealed record BalanceWatchRow(EmployeeProfileDto Profile, decimal Entitlement, decimal Balance, string Flag);` (`"low"` | `"unused"`); `public static class BalanceWatch { public static List<BalanceWatchRow> Build(IEnumerable<EmployeeProfileDto> profiles, DateOnly today, int leaveYearStartMonth); }` — server port of `buildBalanceWatch` in `client/src/components/annual-leave/DashboardHome.tsx:1552`, entitlement = `CurrentYearEntitlement`, progress by days. Keep the two in step; add a comment on each pointing at the other.
- Both intents read profiles via `sender.Send(new GetEmployeeProfileList.Query { RequestingUserId, IsManager = true })`.
- `low-balances`: items Title `DisplayName`, Subtitle `"{Balance} of {Entitlement} days left"` (low) / `"only {used} of {Entitlement} days used"` (unused), Link `null`.
- `person-balance`: candidates = profiles with `DepartmentId != null` whose normalised `DisplayName` (`IntentMatcher.Normalise`) has every word of the argument as a prefix of one of its words. 0 → `"I couldn't find anyone called {arg} in your departments."`; ≥1 → one item each, Subtitle `"{Balance} of {CurrentYearEntitlement} days left"`, Text `"{name} has {Balance} days left."` for one, `"I found {n} people called {arg}:"` for more. Null argument → `"Whose balance? Try “How many days does Maria have left?”"`.

- [ ] **Step 1: Write failing `BalanceWatchTests`** (today 2026-09-15, start month 1): balance 2 → low; 2.5 → not flagged; entitlement 20, balance 17 (15% used, past half) → unused; same on 2026-05-01 → not flagged; `DepartmentId == null` → skipped; entitlement 0 → skipped; sort: low ascending by balance, then unused descending by balance; start month 4 on 2026-03-31 → leave year 2025-04-01..2026-04-01.
- [ ] **Step 2: Write failing `BalanceIntentTests`**: low-balances lists Dept 1 only, never HR's own profile; person-balance "maria" finds "María Ioannou" (accented display name), "nikos" with two Nikoses → 2 items, "zoe" → not-found text, a Dept 2 person → not-found text, HR with no departments → not-found.
- [ ] **Step 3: Run** `--filter "BalanceWatchTests|BalanceIntentTests"` → FAIL.
- [ ] **Step 4: Implement**, register, run → PASS.
- [ ] **Step 5: Commit** `feat(assistant): balance intents for HR`

---

### Task 6: Attendance and timesheet intents

**Files:**
- Create: `Application/Assistant/Intents/AttendanceIssuesIntent.cs`, `TimesheetsMissingIntent.cs`
- Modify: `Application/Assistant/AssistantRegistration.cs`
- Test: `Tests/WorkTrack.Tests/Assistant/AttendanceAndTimesheetIntentTests.cs`

**Interfaces:**
- Consumes: `AttendanceIssuePersonDto`/`CompanyAttendanceDto.IssuePeople` (Task 2); `TimesheetDeadline`, `OwedTimesheets` (Task 1).
- `attendance-issues`: `sender.Send(new GetCompanyAttendance.Query { RequestingUserId, ScopeToCaller = true, NowUtc = caller.NowUtc })`; one item per `IssuePeople` row, Title `EmployeeName`, Subtitle `"Not checked in"` / `"Checked in {local HH:mm}, {Minutes} min late"` (local = org time zone) / `"{Minutes} min over break"`, Link `/attendance-management`. Text `"{n} need a look today:"` / `"Nobody is late, missing or over their break today."`.
- `timesheets-missing`: `TimesheetDeadline.LatestWeekPastDeadline(settings, caller.NowUtc)`, departments from `ManagerAccessScopeResolver.ResolveAsync(context, caller.UserId, ct).ManagedDepartmentIds` (passed as a non-null set, even when empty), `OwedTimesheets.LoadAsync`. Item Subtitle `"Not started"` / `"Draft"` / `"Rejected, not resubmitted"` + `" · {DepartmentName}"`, Link `/timesheets-management`. Text `"{n} haven't submitted the week of {weekStart:d MMM}."` / `"Everyone has submitted the week of {weekStart:d MMM}."`.

- [ ] **Step 1: Write failing tests**: attendance rows map kinds and minutes (reuse Task 2's Monday seed); timesheets lists Dept 1 owers with the right subtitles, excludes Dept 2 and HR; HR with no departments → zero items for both.
- [ ] **Step 2: Run** `--filter AttendanceAndTimesheetIntentTests` → FAIL.
- [ ] **Step 3: Implement**, register, run → PASS.
- [ ] **Step 4: Commit** `feat(assistant): attendance and timesheet intents for HR`

---

### Task 7: Controller and wiring

**Files:**
- Create: `API/Controllers/AssistantController.cs`
- Modify: `API/Program.cs` (beside `AddMediatR` ~L286: `builder.Services.AddAssistantIntents();`)
- Test: `Tests/WorkTrack.Tests/Assistant/AssistantSurfaceTests.cs`

**Interfaces:**
- `[Authorize(Roles = AppRoles.HrAdministrator)] public class AssistantController : BaseApiController` with `[HttpPost("ask")] Task<ActionResult> Ask([FromBody] AskAssistantRequest body, CancellationToken ct)` → `HandleResult(await Mediator.Send(new AskAssistant.Query { Message = body.Message, RequestingUserId = <NameIdentifier> }, ct))`, and `[HttpGet("suggestions")] Task<ActionResult> Suggestions(CancellationToken ct)`. `public sealed record AskAssistantRequest(string Message);` in `Application/Assistant/AssistantContracts.cs`. Route `api/assistant` (whatever `BaseApiController`'s `[Route]` gives).

- [ ] **Step 1: Write failing surface tests**: `The_controller_admits_the_hr_administrator_only` (class `AuthorizeAttribute.Roles == AppRoles.HrAdministrator`); `Ask_is_a_post_and_suggestions_a_get` (templates `"ask"` and `"suggestions"`); `Every_hr_intent_is_registered` — `new ServiceCollection().AddAssistantIntents()` registers 7 `IAssistantIntent` descriptors.
- [ ] **Step 2: Run** `--filter AssistantSurfaceTests` → FAIL.
- [ ] **Step 3: Implement** controller and Program wiring; `dotnet build` clean.
- [ ] **Step 4: Run** `--filter Assistant` (all assistant tests) → PASS.
- [ ] **Step 5: Commit** `feat(assistant): API endpoint for HR`

---

### Task 8: Client — Assistant page, route, sidebar, topbar

**Files:**
- Create: `client/src/lib/api/assistant.ts`; Modify: `client/src/lib/api/index.ts` (export it)
- Create: `client/src/components/assistant/AssistantPage.tsx`
- Modify: `client/src/lib/roles.ts` (add `export const ASSISTANT_ROLES: readonly UserRole[] = ['HR Administrator']`)
- Modify: `client/src/App.tsx` (new `<Route element={<ProtectedRoute roles={[...ASSISTANT_ROLES]} />}><Route path="/assistant" element={<AssistantPage />} /></Route>` beside the Tasks block ~L318)
- Modify: `client/src/lib/mobx/uiStore.ts` (`navigateToAssistant() { this.go('/assistant') }` beside L127)
- Modify: `client/src/components/layout/Sidebar.tsx` (HR branch, L260–266: an **Assistant** item first in the Leave & Time list, `AutoAwesomeRoundedIcon`, `active: onPage('/assistant')`)
- Modify: `client/src/components/layout/Topbar.tsx` (~L446: `else if (path.startsWith('/assistant')) pageTitle = 'Assistant'`)
- Test: `client/src/components/assistant/AssistantPage.test.tsx`; add a case to `client/src/components/layout/Sidebar.test.tsx`

**Interfaces:**
- `assistant.ts`: `export interface AssistantItem { title: string; subtitle: string | null; link: string | null }`; `export interface AssistantAnswer { intent: string; text: string; items: AssistantItem[]; suggestions: string[] }`; `askAssistant(message: string): Promise<AssistantAnswer>` (POST `/assistant/ask`, body `{ message }`); `getAssistantSuggestions(): Promise<string[]>` (GET `/assistant/suggestions`, React Query key `['assistant', 'suggestions']`).
- Page layout per the screenshot: greeting bubble with sparkle avatar — `"Hi {first name}. I can tell you what's waiting for you, who's away, whose balance is low, who's late today and whose timesheet is missing."`; message list; chips (from suggestions) above the input, **always visible**; multiline input, placeholder `"Ask about approvals, absences, balances, attendance or timesheets…"`, `maxLength` 500; Send button (disabled when empty or a request is in flight); Enter sends, Shift+Enter is a newline; footer `"Answers use your departments' data in WorkTrack."`. A typing indicator while pending; on error an assistant bubble `"Sorry, I couldn't answer that. Please try again."`. An answer bubble renders `text` then `items` as a list; an item with a `link` navigates via `useNavigate`. Conversation lives in component state only. Use MUI and the app's existing theme tokens; no new component library.

- [ ] **Step 1: Write failing `AssistantPage.test.tsx`** (mock `lib/api` as other page tests do):
  - `shows the greeting and the suggestion chips`
  - `clicking a chip sends its text and renders the answer with linked items` — answer `{ intent: 'away-today', text: '2 away today', items: [{ title: 'Maria', subtitle: 'Finance', link: '/leave-management' }, …] }`; clicking "Maria" navigates to `/leave-management`.
  - `Enter sends and Shift+Enter does not`
  - `an unknown answer shows its suggestions as chips`
  - `a failed request shows the error bubble and keeps the input usable`
  - Sidebar: `an HR Administrator sees Assistant; a System Administrator, Manager and Employee do not`.
- [ ] **Step 2: Run** `client/node_modules/.bin/vitest run src/components/assistant src/components/layout/Sidebar.test.tsx` → FAIL.
- [ ] **Step 3: Implement** api module, page, route, store method, sidebar, topbar.
- [ ] **Step 4: Run** the same vitest command → PASS; `npm run lint` and `npm run build` in `client/` clean.
- [ ] **Step 5: Commit** `feat(client): HR Assistant page`

---

### Task 9: Document it

**Files:** Modify: `CLAUDE.md` — one paragraph under the HR Administrator bullet: what the Assistant answers, that it is free/intent-matched, that each intent reuses the page's query (name the shared helpers: `OwedTimesheets`, `TimesheetDeadline`, `BalanceWatch` ↔ `buildBalanceWatch`, `CompanyAttendanceDto.IssuePeople`), that the matcher is the seam for a Claude model, and the pinning tests.

- [ ] **Step 1:** Write the paragraph.
- [ ] **Step 2: Commit** `docs: describe the HR Assistant`
