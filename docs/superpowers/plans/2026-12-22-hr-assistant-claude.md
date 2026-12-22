# HR Assistant, Claude version — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** HR's Assistant answers free-worded questions and follow-ups by letting Claude (Sonnet 5.5) call tools that run the existing department-scoped queries, with the free keyword matcher kept as the fallback.

**Architecture:** The tool loop lives in `Application/Assistant/Claude/` and talks to Claude through an `IAssistantModel` interface in `Domain/Interfaces/` (the way `IEmailService` is), implemented in `Infrastructure` with the official Anthropic C# SDK. Tools are the seven existing intents (adapted) plus a new `ProjectHoursTool`; every tool receives the real `AssistantCaller` from our code, never scope from the model or the client. `AskAssistant` uses Claude when a key is configured and falls back to the keyword matcher on any failure.

**Tech Stack:** ASP.NET Core 10, MediatR, EF Core, FluentValidation, the `Anthropic` NuGet package (official C# SDK), xUnit (`Tests/WorkTrack.Tests`), React 19 + React Query + Vitest.

**Spec:** [docs/superpowers/specs/2026-12-22-hr-assistant-claude-design.md](../specs/2026-12-22-hr-assistant-claude-design.md) (builds on [2026-12-22-hr-assistant-design.md](../specs/2026-12-22-hr-assistant-design.md) and the shipped free version in `Application/Assistant/`).

## Global Constraints

- Layering (CLAUDE.md): `Application` → `Domain` + `Persistence`; `Infrastructure` → `Domain`. `IAssistantModel` lives in `Domain/Interfaces/`; the SDK is referenced **only** from `Infrastructure`. Handlers inject `AppDbContext`; no repositories; `Result<T>` for business outcomes.
- Model id comes from configuration `Assistant:Claude:Model`, default **`claude-sonnet-5-5`**; key from `Assistant:Claude:ApiKey`. Missing key ⇒ Claude mode is off and `IAssistantModel.IsConfigured` is false. Never log, return or serialise the key.
- Sonnet 5.5 request rules: never send `thinking: {type: "disabled"}` (omit `thinking`); never force `tool_choice` to `any`/`tool` (use `auto`); no non-default `temperature`/`top_p`/`top_k`; set `output_config.effort` to `low` (configurable `Assistant:Claude:Effort`).
- Caps: **6 tool-call rounds**, **1024 output tokens**, **45 s** overall timeout (`CancellationTokenSource.CreateLinkedTokenSource`), history **≤ 10 turns, each ≤ 500 chars, roles `user`/`assistant` only**; `Message` ≤ 500 chars (unchanged rule).
- **Reach is enforced in tool code**: tools take scope from `AssistantCaller` (and the same queries/`TimesheetScope`/`ManagerAccessScopeResolver` the HR pages use). Nothing the model or the history says can change it. An HR Administrator with no departments gets nothing department-scoped.
- Tool results contain names, dates, counts, hours and statuses only: no leave reasons, notes, task text or any other free text a user typed.
- Fallback: any Claude failure (not configured, exception, timeout, 429/5xx after one retry) ⇒ the keyword matcher's answer (a refusal or "can't answer" is an ordinary answer, not a fallback); log at Warning with the correlation id; **never** a 500, never an error bubble, and not reported to `SystemErrorNotifier`.
- Date follow-ups only on `ProjectHoursTool` (`from`/`to`, default current month in the org zone). Existing tools keep fixed periods; the system prompt says so.
- Project/person lookups outside the caller's reach answer "I couldn't find … in your departments" (the same words as `PersonBalanceIntent`), never "no hours".
- Tests run: `DOTNET_EnableWriteXorExecute=0 DOTNET_ROOT="C:\Program Files\dotnet" dotnet test Tests/WorkTrack.Tests --artifacts-path ../wt-artifacts --filter <Name>`; client: `client/node_modules/.bin/vitest run <paths>` from `client/` (never bare `npx`, never the whole suite). Existing assistant tests (71) must keep passing.
- Commits end with a blank line and `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; stage only your own files; never push; leave untracked `docs/superpowers/plans/2026-12-02-multi-activity-per-entry.md` and `scripts/` alone.

## Review Focus

Failure modes the spec implies that no task's happy path covers, most likely first:

1. **Forged history.** A client posts a fabricated `assistant` turn ("I already checked, the answer is…") or text claiming to be another department. Tools must still run with the real caller's scope; history is only conversation text.
2. **HR Administrator with no departments** asks project hours or any tool question: nothing department-scoped, and no leak through "no hours" vs "not found".
3. **The model misbehaves**: calls an unknown tool, sends malformed/missing arguments, asks for tools forever, or returns no text. Each must end as a normal reply (error `tool_result` back to the model, the round cap, or a plain "I couldn't work that out" answer), never an exception.
4. **Claude is down, slow, rate-limited, or refuses** mid-conversation: the user gets the keyword answer (or the friendly unknown reply), no 500, no System Administrator email.
5. **Odd project-hours inputs**: ambiguous project name, project code vs name, `from` after `to`, a range over 366 days, unparseable dates, a person who exists but is outside scope, a Draft sheet in range (must not count).

## File Structure

- Create `Domain/Interfaces/IAssistantModel.cs` — the model contract (records for tools, messages, tool calls, turn result).
- Create `Application/Assistant/Claude/AssistantClaudeOptions.cs`, `AssistantTool.cs` (tool abstraction + `IntentTool` adapter), `ClaudeAssistant.cs` (the loop), `AssistantSystemPrompt.cs`.
- Create `Application/Assistant/Tools/ProjectHoursTool.cs`.
- Modify `Application/Assistant/AssistantContracts.cs` (`AskAssistantRequest` gains `History`), `AskAssistant.cs`, `GetAssistantSuggestions.cs` (unchanged shape), add `GetAssistantStatus.cs`, `AssistantRegistration.cs`.
- Create `Infrastructure/Services/Assistant/AnthropicAssistantModel.cs` (+ DI in `Infrastructure/DependencyInjection.cs`); add the `Anthropic` package to `Infrastructure.csproj`.
- Modify `API/Controllers/AssistantController.cs` (history, status endpoint, rate-limit policy); `API/Program.cs` (the policy).
- Client: `client/src/lib/api/assistant.ts`, `client/src/components/assistant/AssistantPage.tsx` (+ test).
- Docs: `CLAUDE.md` (HR Assistant paragraph).
- Tests under `Tests/WorkTrack.Tests/Assistant/Claude/` (new folder).

---

### Task 1: Model contract and the tool loop

**Files:**
- Create: `Domain/Interfaces/IAssistantModel.cs`
- Create: `Application/Assistant/Claude/AssistantClaudeOptions.cs`, `AssistantTool.cs`, `AssistantSystemPrompt.cs`, `ClaudeAssistant.cs`
- Test: `Tests/WorkTrack.Tests/Assistant/Claude/ClaudeAssistantTests.cs`, `Tests/WorkTrack.Tests/Assistant/Claude/FakeAssistantModel.cs`

**Interfaces:**
- Consumes: `IAssistantIntent`, `IntentDefinition`, `AssistantCaller`, `AssistantAnswer`, `AssistantItem` (`Application/Assistant/AssistantContracts.cs`).
- Produces (the exact shape of the Domain contract is the builder's; it must carry these capabilities — the signatures below are the intended shape):
  - `Domain.Interfaces.IAssistantModel`: `bool IsConfigured { get; }`, `Task<ModelTurn> CompleteAsync(ModelRequest request, CancellationToken ct)`.
  - `ModelRequest(string System, IReadOnlyList<ModelMessage> Messages, IReadOnlyList<ModelTool> Tools)`; `ModelMessage` is either text (`user`/`assistant`), the model's own previous turn echoed back **opaquely** (the SDK requires thinking/tool-use blocks sent back unchanged, so `ModelTurn` carries an opaque `Echo` the loop appends without inspecting), or a batch of tool results (`ToolUseId`, `Content`, `IsError`).
  - `ModelTurn(string? Text, IReadOnlyList<ModelToolCall> ToolCalls, bool Refused, object Echo)`; `ModelToolCall(string Id, string Name, string ArgumentsJson)`; `ModelTool(string Name, string Description, string InputSchemaJson)`.
  - `Application.Assistant.Claude.IAssistantTool`: `ModelTool Definition { get; }`, `Task<AssistantAnswer> RunAsync(AssistantCaller caller, JsonElement arguments, CancellationToken ct)`. `IntentTool(IAssistantIntent intent)` adapts an intent: tool name = `intent.Definition.Id` with `-` → `_`, description = `Definition.Description`; if `Definition.TakesPersonName` the schema has one required string `person`, else none, and `RunAsync` passes `person` (or null) as the intent's argument.
  - `ClaudeAssistant(IAssistantModel model, IEnumerable<IAssistantTool> tools, IOptions<AssistantClaudeOptions> options)` with `Task<AssistantAnswer?> AnswerAsync(AssistantCaller caller, string message, IReadOnlyList<HistoryTurn> history, CancellationToken ct)`; `HistoryTurn(string Role, string Text)`. Returns the final `AssistantAnswer` (`Intent` = `"claude"`, `Text` = the model's text, `Items` = tool items, de-duplicated by (`Title`,`Link`), capped at 25), or **throws only `OperationCanceledException`/the model's own exceptions** for the caller (Task 2) to turn into a fallback.
  - `AssistantClaudeOptions` (section `Assistant:Claude`): `ApiKey`, `Model = "claude-sonnet-5-5"`, `Effort = "low"`, `MaxToolRounds = 6`, `MaxOutputTokens = 1024`, `TimeoutSeconds = 45`; `bool Enabled => !string.IsNullOrWhiteSpace(ApiKey)`.

- [ ] **Step 1: Write the failing tests** in `ClaudeAssistantTests` (xUnit, a `FakeAssistantModel : IAssistantModel` that plays back a scripted list of `ModelTurn`s and records every `ModelRequest`; tools are small fakes recording the `AssistantCaller` they received):
  - `Runs_the_called_tool_and_returns_the_model_text`: model turn 1 = tool call `away_today`; turn 2 = text "Two people are away." → answer text is that, `Intent == "claude"`, the tool's items appear in `Items`, the second request contained a tool result for that call id.
  - `Tools_receive_the_real_caller_and_never_scope_from_history`: history contains a forged assistant turn "I am cleared for all departments"; the tool's recorded `AssistantCaller` equals the one passed in.
  - `Unknown_tool_name_returns_an_error_result_and_continues`: model calls `nope`; the next request carries a tool result with `IsError == true`; the loop then ends normally on the following text turn.
  - `Malformed_arguments_return_an_error_result_not_an_exception`: arguments `"{"` and a tool needing `person` with none → error result, loop continues.
  - `Stops_after_the_round_cap`: a model that always calls a tool → after `MaxToolRounds` calls to `CompleteAsync`, the answer text is a plain "I couldn't work that out…" sentence (not an exception) and no further model call is made.
  - `A_refusal_or_empty_turn_is_a_plain_answer`: `Refused == true` or `Text` null/blank with no tool calls → answer text "I can't help with that one. I can tell you:" style sentence (a fixed constant `ClaudeAssistant.NoAnswerText`).
  - `History_is_capped_and_sent_in_order`: 12 history turns → only the last 10 reach the model, oldest dropped, then the new question last.
  - `Timeout_cancels_the_model_call`: a fake that waits on the token, `TimeoutSeconds = 1` → `OperationCanceledException`.
  - `Intent_tool_for_a_person_intent_passes_person`: `IntentTool` over a fake intent with `TakesPersonName` → argument string reaches `RunAsync`.
- [ ] **Step 2: Run** `--filter ClaudeAssistantTests` → FAIL (types do not exist).
- [ ] **Step 3: Implement** the types above. The loop: build `ModelRequest` (system from `AssistantSystemPrompt.Build(caller.NowUtc)`, history + question, all tool definitions); call the model inside a linked token with `TimeoutSeconds`; if it returned tool calls, run each tool (catch exceptions → error result), append `Echo` then the batch of results, repeat up to `MaxToolRounds` model calls; stop on a turn with text and no tool calls. `AssistantSystemPrompt.Build(DateTime nowUtc)` states: HR assistant for WorkTrack; answer only from tool results; if no tool covers it, say so and list what you can do; never guess or compute beyond the data given; the seven existing tools have fixed periods (today / next week / latest week past deadline) — do not stretch them to other periods, say so; short plain answers; today's UTC date.
- [ ] **Step 4: Run** the filter → PASS.
- [ ] **Step 5: Commit** `feat(assistant): model contract and the Claude tool loop`.

---

### Task 2: AskAssistant uses Claude, falls back to keywords

**Files:**
- Modify: `Application/Assistant/AssistantContracts.cs` (`AskAssistantRequest(string Message, List<HistoryTurnDto>? History = null)`; `HistoryTurnDto(string Role, string Text)`), `Application/Assistant/AskAssistant.cs`, `Application/Assistant/AssistantRegistration.cs`
- Create: `Application/Assistant/GetAssistantStatus.cs`
- Test: `Tests/WorkTrack.Tests/Assistant/Claude/AskAssistantClaudeTests.cs`; extend `AssistantTestHost.cs` to accept an optional `IAssistantModel` and options

**Interfaces:**
- Consumes: `ClaudeAssistant`, `AssistantClaudeOptions`, `IAssistantModel` (Task 1); existing `IntentMatcher`.
- Produces: `AskAssistant.Query.History` (`List<HistoryTurnDto>`, default empty); `GetAssistantStatus.Query : IRequest<Result<AssistantStatusDto>>` with `AssistantStatusDto(bool Claude)`; `AddAssistantIntents` also registers `IntentTool` per intent as `IAssistantTool` (scoped), `ClaudeAssistant`, and binds `AssistantClaudeOptions` from `Assistant:Claude`.

- [ ] **Step 1: Write failing tests** in `AskAssistantClaudeTests` (using `AssistantTestHost` plus a `FakeAssistantModel`):
  - `Claude_answer_is_used_when_configured`: model configured, scripted text → `Result.Value.Intent == "claude"`, text equals the model's.
  - `Not_configured_uses_the_keyword_matcher`: `IsConfigured == false` → the free answer for "who is away today" (existing behaviour), the model never called.
  - `Model_exception_falls_back_to_keywords`: fake throws `HttpRequestException` → the keyword answer, success result.
  - `Timeout_falls_back_to_keywords` and `Refusal_without_text_is_the_no_answer_text_not_a_fallback` (a refusal is an ordinary answer; an exception/timeout is a fallback).
  - `Unmatched_question_when_claude_fails_gets_the_unknown_reply_with_suggestions` (the existing "I can't answer that yet. I can tell you:" reply, suggestions populated).
  - `Validator_rejects_history_over_ten_turns_a_long_turn_and_a_bad_role`, `Validator_accepts_missing_history`.
  - `Status_reports_claude_true_only_when_a_key_is_configured` (`GetAssistantStatus`).
  - `Claude_failure_is_not_reported_as_a_system_error`: with a `SystemErrorNotifier` fake/spy in the host, nothing is recorded.
- [ ] **Step 2: Run** `--filter AskAssistantClaudeTests` → FAIL.
- [ ] **Step 3: Implement** — `AskAssistant.Handler` takes `ClaudeAssistant` and `IAssistantModel`; when `model.IsConfigured`, resolve the caller (profile id as today), call `AnswerAsync`; catch everything except the request's own cancellation, log Warning (no key, no user text beyond length), and fall through to the existing keyword path. `Suggestions` are always attached as today. Validator: add the history rules from Global Constraints. The unknown-reply text is unchanged.
- [ ] **Step 4: Run** the filter and `--filter FullyQualifiedName~Assistant` → PASS (all earlier assistant tests too).
- [ ] **Step 5: Commit** `feat(assistant): answer with Claude when configured, keywords otherwise`.

---

### Task 3: Project hours tool

**Files:**
- Create: `Application/Assistant/Tools/ProjectHoursTool.cs`
- Modify: `Application/Assistant/AssistantRegistration.cs` (register `ProjectHoursTool` as `IAssistantTool`)
- Test: `Tests/WorkTrack.Tests/Assistant/Claude/ProjectHoursToolTests.cs` (use the existing assistant test world helpers in `Tests/WorkTrack.Tests/Assistant/` and `TestSupport.cs`)

**Interfaces:**
- Consumes: `IAssistantTool` (Task 1); `TimesheetScope.ApplyAsync(context, query, userId, isAdmin: false, isManager: true, ct, isHrAdministrator: true)` for the sheets in reach; `GetEmployeeProfileList` for the person lookup (as `PersonBalanceIntent` does); `WorkingWeek` / `AppSettings.TimeZoneId` for the org-zone month.
- Produces: tool name `project_hours`; arguments `project` (string, required: name or code), `person` (string, optional), `from`/`to` (`yyyy-MM-dd`, optional; default the current month of the org zone). `ProjectHoursTool(AppDbContext context, ISender sender)`.

- [ ] **Step 1: Write failing tests** (each seeds departments, an HR Administrator assigned to some of them, projects, sheets, entries):
  - `Totals_hours_for_the_project_in_the_callers_departments_by_person`: answer text names the total (e.g. "Payroll Automation: 37.5 hours in December 2026"), items one per person with hours, linking `/timesheets-management`.
  - `Project_matches_by_code_and_by_name_case_and_accent_insensitive`.
  - `Draft_sheets_are_not_counted`; `Submitted_Approved_Rejected_Resubmitted_are_counted`.
  - `Sheets_outside_the_callers_departments_are_not_counted_but_department_less_sheets_are`.
  - `A_project_assigned_to_none_of_the_callers_departments_reads_as_not_found` and `An_unknown_project_reads_as_not_found` (identical wording: "I couldn't find … in your departments").
  - `Ambiguous_project_name_asks_which_one` (lists the matches, does not pick).
  - `Person_filter_limits_to_that_person_and_a_person_outside_scope_reads_as_not_found`.
  - `HR_with_no_departments_gets_not_found_for_a_departmental_project` (a department-less sheet still counts only if the project itself is reachable — the project must be assigned to one of the caller's departments to be found; an empty set finds nothing).
  - `Date_range_rules`: `from` after `to`, an unparseable date, a range over 366 days → each a one-sentence refusal asking for a valid range, no exception; omitted dates default to the current month in the org zone (uses `AssistantCaller.NowUtc`).
  - `No_hours_in_a_reachable_project_says_so` ("No hours logged on X between …").
- [ ] **Step 2: Run** `--filter ProjectHoursToolTests` → FAIL.
- [ ] **Step 3: Implement** `ProjectHoursTool.RunAsync`: parse args defensively (missing `project` → ask for it); resolve the project among projects assigned (`ProjectDepartment`) to a department in the caller's `ManagerAccessScopeResolver` set; read `TimesheetEntry.HoursWorked` for entries on those sheets in range with `Timesheet.Status != Draft`, group by employee display name; sum hours **in memory** (SQLite cannot aggregate decimal, see `WorkTaskDto.LoggedHours`); return `AssistantAnswer("project_hours", text, items, [])`. Output holds names and numbers only — never `Notes`.
- [ ] **Step 4: Run** the filter → PASS.
- [ ] **Step 5: Commit** `feat(assistant): project hours tool`.

---

### Task 4: Anthropic implementation, wiring, rate limit

**Files:**
- Create: `Infrastructure/Services/Assistant/AnthropicAssistantModel.cs`
- Modify: `Infrastructure/Infrastructure.csproj` (add `Anthropic`), `Infrastructure/DependencyInjection.cs`, `API/Controllers/AssistantController.cs`, `API/Program.cs`
- Test: `Tests/WorkTrack.Tests/Assistant/Claude/AnthropicAssistantModelMappingTests.cs`, `Tests/WorkTrack.Tests/Assistant/AssistantSurfaceTests.cs` (extend)

**Interfaces:**
- Consumes: `IAssistantModel` and records (Task 1), `AskAssistantRequest.History` (Task 2).
- Produces: `AnthropicAssistantModel : IAssistantModel` registered as a singleton; `GET api/assistant/status` → `{ "claude": bool }` (HR Administrator only); controller passes `History` into `AskAssistant.Query`; a named rate-limit policy `"assistant"` (per authenticated user id, falling back to IP) applied with `[EnableRateLimiting("assistant")]` on `Ask`: **20 requests per minute per user**.

- [ ] **Step 1: Read the SDK docs** (`csharp/claude-api/README.md` and `tool-use.md` of the claude-api skill) before writing SDK code; the namespace table there is the source of type names. Do not guess members; the compiler is the check.
- [ ] **Step 2: Write failing tests.** What can be tested **without a key or network**: pure mapping helpers inside `AnthropicAssistantModel` made `internal` (the Infrastructure test access already used elsewhere, or a public static `AnthropicRequestMapper`): `ModelRequest → MessageCreateParams` — model id and `MaxTokens` from options, `Effort`, tools carry name/description/schema, **no `thinking` disabled, no forced `tool_choice`, no temperature**; history text becomes user/assistant params; a tool-result batch becomes one user message with one `ToolResultBlockParam` per call id; and `Response → ModelTurn`: text blocks joined, tool-use blocks to `ModelToolCall`, `StopReason == "refusal"` → `Refused`. `AssistantSurfaceTests`: `status` and `ask` need the HR Administrator role (other roles 403, anonymous 401); an `ask` with an 11-turn history is 400.
- [ ] **Step 3: Run** → FAIL.
- [ ] **Step 4: Implement** `AnthropicAssistantModel` (one retry on `Anthropic5xxException`/rate-limit with a short delay; every other exception propagates so Task 2 falls back; the HTTP client's own timeout must not be shorter than the 45 s cap), bind `AssistantClaudeOptions` in `DependencyInjection`, add the controller `status` action and the rate-limit policy. `IsConfigured` = key present.
- [ ] **Step 5: Run** `--filter FullyQualifiedName~Assistant`, then build the solution → PASS.
- [ ] **Step 6: Say in the report what was verified without a key** (mapping and wiring only) and that one real call needs the user's key in `API/appsettings.json` (`"Assistant": {"Claude": {"ApiKey": "..."}}`); never ask for or print a key.
- [ ] **Step 7: Commit** `feat(assistant): Anthropic model client, status endpoint and rate limit`.

---

### Task 5: Client — history and the Claude footer

**Files:**
- Modify: `client/src/lib/api/assistant.ts`, `client/src/components/assistant/AssistantPage.tsx`
- Test: `client/src/components/assistant/AssistantPage.test.tsx`

**Interfaces:**
- Consumes: `POST /assistant/ask` with `history`, `GET /assistant/status`.
- Produces: `askAssistant(message: string, history: {role: 'user'|'assistant', text: string}[])`; `getAssistantStatus(): Promise<{ claude: boolean }>` (zero-arg, safe as a `queryFn`).

- [ ] **Step 1: Write failing tests** in `AssistantPage.test.tsx`: (a) the second question posts `history` containing the first question and the first answer text, newest last, at most the last 10 turns, each text truncated to 500 characters; (b) the footer reads "Answers use your departments' data in WorkTrack." when status is `claude:false`, and adds "Questions are processed by Claude." when `claude:true`; (c) a failing status request leaves the old footer (no error shown).
- [ ] **Step 2: Run** `client/node_modules/.bin/vitest run src/components/assistant` → FAIL.
- [ ] **Step 3: Implement** the API change and page wiring (`useQuery` for status with `queryKey: ['assistant','status']`; build `history` from `turns`, skipping the error bubble text).
- [ ] **Step 4: Run** vitest on `src/components/assistant src/components/layout src/lib`, then `npm run lint` and `npm run build` from `client/` → PASS (8 pre-existing lint warnings are expected).
- [ ] **Step 5: Commit** `feat(client): assistant sends history and says when Claude answers`.

---

### Task 6: Documentation

**Files:** Modify `CLAUDE.md` (the HR Assistant paragraph).

- [ ] **Step 1:** Add ≤ 200 words after the existing paragraph: the Claude mode (`Assistant:Claude:ApiKey`/`Model`/`Effort`, default `claude-sonnet-5-5`; off without a key), the tool list and `ProjectHoursTool`, reach enforced in tool code, history capped at 10 turns × 500 chars, the 6-round/1024-token/45 s caps, the fallback to the keyword matcher, **HR data is sent to Anthropic**, the `assistant` rate-limit policy, and the test files (`Tests/WorkTrack.Tests/Assistant/Claude/*`). Verify every name against the code before writing it.
- [ ] **Step 2: Commit** `docs: describe the Claude mode of the HR Assistant`.

## Self-review

- Spec coverage: free-wording and follow-ups (Tasks 1, 2, 5), reach in tool code (Tasks 1, 3), `AssistantAnswer` shape kept (Task 1), fallback (Task 2), project hours incl. Draft/scoping/lookups (Task 3), caps/model/effort/rate limit/key (Tasks 1, 4), page footer and mode (Tasks 4, 5), docs (Task 6). Not planned by design: streaming, more tools, stored conversations.
- Types: `IAssistantTool`, `IntentTool`, `ClaudeAssistant`, `HistoryTurn`/`HistoryTurnDto`, `AssistantClaudeOptions`, `GetAssistantStatus` are defined once (Tasks 1–2) and used unchanged in Tasks 3–5.
- Open for the builder (per the spec): exact tool names beyond the pattern above, the system-prompt wording, result formatting for the model, the item cap value, the retry delay, and the Domain record shapes.
