# HR Assistant, Claude version — design

Date: 2026-12-22
Status: approved by the user (model: Sonnet 5.5). The user asked for "the Claude version" after the free
version shipped ([2026-12-22-hr-assistant-design.md](2026-12-22-hr-assistant-design.md)),
saying the assistant "need to answer everything", and that it will run on the IIS host.

## Intent

HR types a question in their own words ("how many hours were spent on the Payroll
Automation project?", "and last month?", "who's off next week and also late today?") and
Claude answers it, instead of the keyword matcher answering one of seven fixed
questions or saying "I can't answer that yet".

Claude never sees the database. It is given a **list of tools** and calls them. Each tool
is one of today's intents (or a new one) and runs the same scoped query the matching HR
page uses, for the calling HR Administrator's departments only. Claude reads the tool
results and writes the reply. So the assistant's reach is exactly the tool list: "answer
everything" means "keep adding tools", and this piece builds the machinery plus the first
new tool.

## Goals

- Free-wording questions and **follow-ups** ("and last month?") work.
- Questions that need two tools are answered by calling both.
- **Reach is unchanged**: every tool takes the caller's scope from our code, never from
  anything Claude or the client says. An HR Administrator with no departments assigned
  still gets nothing department-scoped.
- Answers keep today's shape: a sentence plus linked rows (`AssistantAnswer`), so the page
  keeps its chips, links and bubbles.
- When Claude cannot be used (no key configured, the service is down, a timeout) the
  assistant **falls back to the free keyword matcher** and still answers the seven known
  questions. The free version never goes away: it is the dev/test mode and the fallback.
- One new tool, **project hours**: hours logged on a project (optionally one person, an
  optional date range, default the current month), from timesheet entries in the caller's
  departments.

## Non-goals

- No actions from chat (approve, reject, return). Answers link to the page that does it.
- No model-written database queries and no raw table access (see Approaches).
- No Manager or Employee assistant; the design must not prevent them.
- No stored conversations and no cross-session memory. History lives in the page and is
  sent with each question.
- No streaming of the reply in this piece (the page keeps its typing indicator).
- No tools beyond project hours now. Further tools are added one at a time afterwards.

## Anti-goals

- An answer that shows data outside HR's departments, by any phrasing or by a crafted
  history. Reach is enforced in tool code, so this must hold even if the model is told
  to ignore its instructions.
- An answer that disagrees with the HR page it comes from (same rule as the free version).
- Claude inventing a number. With no tool for a question it says it cannot answer that;
  it does not guess.
- Free text a user typed elsewhere (leave reasons, task descriptions, comments) reaching
  the model. Tools return names, dates, counts, hours and statuses only.
- A Claude outage turning into an error bubble or a 500 for the user.

## Constraints

- Runs on the IIS host. It needs outbound HTTPS to `api.anthropic.com` and an API key in
  `appsettings.Production.json` (gitignored). The key is never committed, logged or sent
  to the client.
- **HR data goes to Anthropic**: employee names, leave and balance figures, attendance
  and hours, whatever the tools return. This is stated on the page's footer line and in
  `CLAUDE.md`, and the whole feature is switched off unless `Assistant:Claude:ApiKey` is
  set.
- Project layering (CLAUDE.md): `Application` references `Domain` + `Persistence`;
  `Infrastructure` references `Domain`. So the model client is an interface in
  `Domain/Interfaces/` (the way `IEmailService` is) with the Anthropic implementation in
  `Infrastructure`, and the tool loop lives in `Application/Assistant/`, testable with a
  fake model.
- Use the **official Anthropic C# SDK**, with the model id from configuration.
- Handlers inject `AppDbContext`; no repositories. `Result<T>`; no throwing for business
  errors. Existing HR-Administrator-only gate on `AssistantController` stays.

## Approaches

1. **Claude calls our intents as tools (chosen).** Claude picks tools and arguments,
   we run them scoped, Claude words the answer. Trades: more per-question cost and a few
   seconds of latency than keywords; coverage grows only as tools are written. In return
   it handles any wording, follow-ups and multi-part questions, and reach stays in our
   code. This is the seam the free version was built for.
2. **Claude only classifies the question into one of the seven intents.** Cheapest and
   safest, and still answers in the fixed templated sentences. Rejected: it cannot answer
   anything new and has no follow-ups, so it would not meet "answer everything".
3. **Claude is given the data or a query tool and finds the answer itself.** Widest
   reach. Rejected: model-written queries bypass department scoping, and handing over
   whole tables sends far more personal data to a third party than any question needs.

Picked by me (the user left the "how" to me when they said "proceed").

## The design

- **Request:** `POST api/assistant/ask` gains an optional `History` (the recent turns, user
  and assistant text only). Validator: at most 10 turns, each at most 500 characters,
  roles limited to `user`/`assistant`; the new `Message` rule (500 characters) is
  unchanged. The client sends the turns it already shows. A forged history cannot widen
  reach, because tools ignore it.
- **Orchestration** (`Application/Assistant`): a loop that sends system prompt + history +
  question + tool definitions to the model; when the model asks for tools, runs each
  through the existing `IAssistantIntent.RunAsync` with the real `AssistantCaller`
  (profile, departments, `NowUtc`), returns the results, and repeats until the model
  answers. Caps: **6 tool-call rounds**, **1024 output tokens**, a **45-second** overall
  timeout.
- **Tools:** each existing `IntentDefinition` becomes a tool (its `Description` is the
  tool description, which is what those fields were written for). `TakesPersonName`
  intents take a `person` string argument. Project hours is one new
  `IAssistantIntent`. Tool results go back as compact text of `AssistantAnswer.Text` plus
  the item titles and subtitles.
- **Reply:** `AssistantAnswer.Text` is Claude's final text; `Items` are the union of the
  items the tools returned (capped, de-duplicated by link and title) so links still
  render; `Suggestions` unchanged. `Intent` reports `claude`, or the fallback matcher's
  intent id.
- **System prompt:** the assistant for an HR Administrator of WorkTrack; answer only from
  tool results; if no tool covers it, say so plainly and name what it can do; never
  guess or compute across data you were not given; short plain answers; today's date and
  the org's working-week context are supplied.
- **Fallback:** if `ApiKey` is missing, or the call throws or times out, the
  handler runs the keyword matcher and answers from that. Failures are logged at
  Warning with the correlation id, not sent to the System Administrator as a system
  error, and never shown as an error to the user. A refusal or "can't answer" from
  Claude is an ordinary answer, not a fallback.
- **Model and cost:** the model id is configuration (`Assistant:Claude:Model`), default
  **`claude-sonnet-5-5`** (the user's choice), with `effort` set to `low` or `medium` for
  latency (its own default is `high`); one config value switches to `claude-opus-5-5`.
  Sonnet 5.5 request rules the builder must respect: do not send
  `thinking: {type: "disabled"}` (a 400; omit `thinking` or use adaptive), do not force
  `tool_choice` to `any`/`tool` (a 400; use `auto`), and send no non-default
  `temperature`/`top_p`/`top_k`. Each call logs input and output token counts. A per-user
  rate limit (existing rate-limiting setup) bounds spend, and the user sets a monthly
  spending limit in their Anthropic account.
- **Project hours tool:** inputs `project` (name or code, matched like the person-name
  lookup, an ambiguous or unknown project is answered as such, not guessed), optional
  `person`, optional `from`/`to` dates (default the current month in the org's zone).
  Reads `TimesheetEntry.HoursWorked` for sheets whose `DepartmentId` is in the caller's
  set (plus department-less sheets, as the other timesheet reads do), in any sheet
  status except Draft, since an unsubmitted sheet is not HR's to read yet (matching
  All Timesheets). Returns the total and a per-person breakdown linking to
  `/timesheets-management`.
- **Page:** nothing structural changes. It sends `History`, shows the same bubbles and
  chips, and the footer line says answers use the departments' data and that questions
  are processed by Claude (shown only when Claude is on; the suggestions endpoint
  reports which mode the server is in).

## Calls I made (from the builder check; please correct if wrong)

- **Date follow-ups work for project hours only.** "And last month?" works after a
  project-hours answer because that tool takes `from`/`to`. The seven existing tools keep
  their fixed periods (today, next week, latest week past its deadline); the system prompt
  tells Claude not to stretch them to other periods and to say so. Giving every
  intent a date argument means changing the attendance, away and timesheet queries behind
  them, which is a separate and much larger piece of work.
- **Lookups never reveal what is outside HR's reach.** In project hours, a project not
  assigned to any of the caller's departments and a person outside their scope are both
  answered "I couldn't find ... in your departments", the same as the person-balance
  intent does, never "no hours", which would confirm it exists.

## Left to the builder

- Exact tool names and JSON argument schemas, the system prompt wording, how tool results
  are formatted for the model, the item cap, retry policy for transient API errors
  (one retry is fine), and the shape of the `Domain` interface.
- How to test: a fake model client drives the loop (tool round trips, the caps, the
  fallback, a forged history, an HR Administrator with no departments, the project-hours
  scoping). A real call needs a key the builder will not have; the plan must say what
  was verified without one.
- Whether `effort` and `thinking` settings are exposed in configuration.
- Wording of `CLAUDE.md` additions (the HR Assistant paragraph gets a short Claude
  section).

## Open points for the user

- **Model:** decided by the user: Sonnet 5.5 (about half the price of Opus 5.5, a little
  less capable). Changeable later in one config value.
- **Who may switch it on:** a config key (`ApiKey`) for now. A System Administrator
  setting on the Task-Settings model is possible later.
