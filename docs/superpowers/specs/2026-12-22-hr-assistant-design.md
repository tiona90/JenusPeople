# HR Assistant — design

Date: 2026-12-22
Status: draft, awaiting approval — free version (no AI model) confirmed by the user

## Intent

An **Assistant** page — a chat panel modelled on the reference screenshot (greeting,
suggested-question chips above a message box, answers as chat bubbles) — where a
Leave & Time user types a question and gets an answer drawn from WorkTrack's own data.
It starts with the **HR Administrator**; the Manager and the Employee follow in later
pieces of work with their own question sets.

It is **free to run**: no AI model, no external service, no data leaves the server.
The assistant understands a fixed set of questions. The design deliberately leaves the
seam where a real model (Claude, via the Anthropic API) can be plugged in later: each
question becomes a tool the model calls, and the page and the queries stay as they are.

## Goals

- HR asks, in their own words, one of a known set of questions and gets a short
  sentence plus a list of the people/items concerned, each linking to the page where
  they act on it.
- Answers respect exactly the reach HR has everywhere else: their assigned
  departments (`UserDepartment` rows via `ManagerAccessScopeResolver`) plus
  department-less rows, never the whole company.
- Suggested-question chips make the set discoverable; a question the matcher does not
  recognise gets a friendly "I can answer these:" reply listing the chips.

## Non-goals (this piece)

- No AI model, no API key, no billing.
- Manager and Employee versions (later; the design must not prevent them).
- No actions from chat (approve, reject, return). Answers link to the page that does it.
- No stored chat history — the conversation lives in the page's state and is gone on
  reload.
- No free-form analytics ("average lateness by department last quarter").

## Anti-goals

- **An answer that disagrees with the page it links to.** Every answer must come from
  the same query (or the same client/server rule) the corresponding HR page uses. If the
  assistant says 3 requests wait on HR and the HR dashboard says 4, the feature has failed.
- **Leaking reach.** An HR Administrator must never see a person or a row outside
  their departments through the assistant.
- Pretending to be an AI. The greeting and the unrecognised-question reply say plainly
  what it can answer.

## Constraints

- Backend follows the project's patterns: thin controller → MediatR query →
  `Result<T>` → `HandleResult`. Handlers inject `AppDbContext` (no repository).
- Client: React 19 + MUI, React Query for the call, react-router route gated by roles.
- Tests: handler tests on `TestDb`/`TransactionalTestDb`; client tests in Vitest.

## Approaches considered

1. **Server answers (chosen).** `POST /api/assistant/ask` → a matcher maps the text to
   an *intent* → the intent runs the existing scoped queries → structured answer.
   Picked because the matcher is exactly the piece a model replaces later; the intents
   become the model's tools unchanged. Costs a new endpoint, handler and tests now.
2. **Browser answers** from the lists HR's dashboard already loads. Quickest, no backend,
   but connecting a model later needs the server built anyway, so little carries over.
3. **Chips only, no typing.** Simplest, but not the chat in the screenshot and nothing to
   swap a model into.

## The design

### HR question set (v1)

| Intent id | Example phrasings | Answer source (must match) |
|---|---|---|
| `pending-approvals` | "what's waiting for me", "pending approvals", "what do I need to approve" | Leave rows with HR (AwaitingHrApproval, plus Pending on a type with no manager stage) and timesheets with HR (not `AwaitingManager`) — the same rows the HR dashboard queue shows. Links: Leave Management / All Timesheets. |
| `away-today` | "who's away today", "who is off", "on leave today" | Approved leave covering today in HR's reach. |
| `away-next-week` | "who's away next week", "absences next week" | Approved leave overlapping next Mon–Sun. |
| `low-balances` | "low balances", "who is running out of leave" | Same rule as the HR dashboard's "balances to watch" (`buildBalanceWatch`: ≤2 days left, or <25% used with half the leave year gone). |
| `attendance-issues` | "who's late", "who hasn't checked in", "attendance today" | `GetCompanyAttendance` issues for HR's scope (late, not checked in, over break). |
| `timesheets-missing` | "missing timesheets", "who hasn't submitted" | People in reach with no Submitted/Approved/Resubmitted sheet for the latest week past its deadline — the rule `late-submissions` uses (`LatestTimesheetWeekPastDeadline`). |
| `person-balance` | "how many days does Maria have left", "balance for Nikos" | One person's current-year entitlement and remaining balance (`GetEmployeeProfileList`'s `CurrentYearEntitlement` / `LeaveBalance`). Ambiguous name → list the matches and ask which. Name outside reach → "I couldn't find anyone called X in your departments." |

### Decisions settled after review (author's calls — check these)

- **`attendance-issues` lists one row per person** (decided by the user): late (with
  check-in time and minutes late), not checked in, over break (minutes over), each
  linking to `/attendance-management`. `GetCompanyAttendance` currently produces
  summary sentences (per-department "not checked in" counts, late names truncated after
  `LateNamesShown`). Split its issue-building so a per-person list is computed first and
  the dashboard's sentences are built from that list; the assistant reads the list.
  The dashboard's output must stay byte-for-byte the same (existing
  `GetCompanyAttendance` tests unchanged and passing). Short days, overtime and the
  on-leave summary are not in this intent.
- **Links** point at real routes: `/leave-management`, `/timesheets-management`,
  `/attendance-management`, and the user's profile on Users where relevant.
- **Clock.** "Today" and "next week" are the **org-local** date (`AppSettings.TimeZoneId`,
  via `WorkingWeek.TodayLocal`), the same reading the attendance queries and reminders
  use. `away-next-week` (next Mon–Sun) is a new view with no page to match; it is held
  to the same leave rows and statuses as `away-today`, only the date window differs.
- **`timesheets-missing`.** Pull `LatestTimesheetWeekPastDeadline` and the "who has no
  submitted sheet for it" selection out of `ReminderDispatcher` into a shared helper
  under `Application/Timesheets/Support/`; the `late-submissions` reminder and the daily
  report call the helper, unchanged in behaviour (their existing tests must still pass).
  Same population as the reminder: active Employees and Managers who had joined by the
  week's end — HR's own row never counts. Rows link to `/timesheets-management`.
- **Exclusions follow the HR dashboard, intent by intent.** The approval queue leaves
  out the caller's own leave and timesheets; balances skip department-less profiles
  (every administrator, HR included); away lists follow the dashboard's "away" card.
  `person-balance` cannot name an administrator.
- **One rule, two copies, pinned.** The HR dashboard keeps its client-side
  `buildBalanceWatch` and queue filter for now; the server gets ports of them in
  `Application/Assistant/Support/`. Each port's tests use the same cases as the client's
  tests, so a drift shows up as a failing test. Moving the dashboard onto the server
  result is a later cleanup, not this piece.

### Server

- `API/Controllers/AssistantController.cs` — `POST /api/assistant/ask`, body
  `{ message: string }` (max 500 chars). Gated `[Authorize(Roles = HR Administrator)]`
  for v1; the gate widens to `LeaveAndTimeRoles` when Manager/Employee sets ship.
  Sets the caller's id and role flags on the query, the way the leave and timesheet
  controllers do.
- `Application/Assistant/` —
  - `AskAssistant` query + handler: runs the matcher, then the matched intent.
  - `IntentMatcher` — pure, no I/O: normalises text (lower-case, strip punctuation),
    scores each intent's keyword/phrase list, returns the best intent above a threshold
    plus any extracted argument (a person's name for `person-balance`). Pure so it is
    table-tested; this is the class an AI model replaces.
  - One class per intent implementing `IAssistantIntent { Id; Roles; Task<AssistantAnswer> RunAsync(ctx) }`.
    Each **calls the existing MediatR query** (via `ISender`) with the same flags the
    page's controller passes, rather than re-querying, so scope and rules cannot drift.
    Where the rule lives only on the client (`buildBalanceWatch`, the HR-queue filter
    `isWithManager`), port it to a shared server helper and keep the client copy in step
    — or, if a server-side equivalent already exists, use that.
- `AssistantAnswer` DTO: `{ intent, text, items: [{ title, subtitle, link }], suggestions: string[] }`.
  `link` is a client route (e.g. `/leave-management`, `/timesheets-management`). Unrecognised →
  `intent: "unknown"`, text naming what it can do, `suggestions` = the chips.
- `GET /api/assistant/suggestions` — the chip texts for the caller's role, so the
  server owns the question set.

### Client

- Route `/assistant`, gated to HR Administrator in `App.tsx` for v1.
- Sidebar: **Assistant** entry for HR Administrators (sparkle icon, as in the
  screenshot); topbar title "Assistant" with subtitle "Answers from your departments'
  leave, attendance and timesheets".
- `AssistantPage`: greeting bubble ("Hi {first name}. I can tell you what's waiting
  for you, who's away, low balances, attendance today and missing timesheets."), the
  message list, chips above the input (hidden once the conversation has started, or
  kept — builder's call), a multiline input with Send (Enter sends, Shift+Enter new
  line), footer note "Answers use your departments' data in WorkTrack."
- An assistant bubble renders `text` and then `items` as a compact list whose rows link
  via the router; an empty list says so ("Nobody is away today.").
- `lib/api/assistant.ts` — `askAssistant(message)`, `getAssistantSuggestions()`.
- Typing indicator while the request is in flight; an error bubble on failure.

### Future: connecting Claude

Swap `IntentMatcher` for a call to the Anthropic API with each `IAssistantIntent`
exposed as a tool (its id, a description and an argument schema). The intents, scope
handling, DTO and page are unchanged. Not built now; v1 only keeps intents
self-describing (id + description + args) so this is a drop-in.

## Testing

- `IntentMatcherTests` — table of phrasings → intent (and name extraction), plus
  near-misses → unknown.
- Per-intent handler tests on `TestDb`: an HR Administrator assigned department A sees
  A's rows and department-less rows, never B's; counts equal what the page's own query
  returns for the same caller.
- `AssistantSurfaceTests` — the endpoint refuses System Administrator, Manager, Employee
  in v1.
- `AssistantPage.test.tsx` — greeting, chip sends its text, answer renders items as
  links, unknown reply shows suggestions, error bubble.

## Left to the builder

- Exact keyword lists and scoring threshold.
- Exact wording of each answer sentence.
- Whether chips stay visible after the first question.
- Name matching details for `person-balance` (first name, full name, accents).
