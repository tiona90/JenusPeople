# Manager Assistant — design

Date: 2026-12-22. Builds on `2026-12-22-hr-assistant-claude-design.md` (read that first).

## Intent

A Manager opens the same Assistant page and asks plain-language questions about **their own team**: who is away, what is waiting for their decision, whose balance is low, who is late today, who owes a timesheet, hours on a project, a person's leave or timesheets. Same two modes as HR's: free keyword matching by default, Claude with tools when `Assistant:Claude:ApiKey` is set, falling back to the keyword matcher on any Claude failure.

Why: the HR Administrator's assistant works and the Manager's dashboard shows the same kind of facts across several pages; the Manager has the same "I have to open four pages to answer one question" problem.

## Goals / non-goals

Goals: Manager role can use `/assistant`; every answer is scoped to the Manager's departments exactly as the Manager's own pages are; HR's behaviour is unchanged.
Non-goals: an Employee assistant (still later); new Manager-only tools; conversation storage changes; any write action (the assistant only reads).
Anti-goals: a Manager seeing something their pages do not show them; widening HR reach (department-less rows) to a Manager; the model or the request choosing the role or the scope.

## Decisions

1. **Role comes from the server, never the request.** `AssistantCaller` gains `Role` (`Hr` or `Manager`), resolved in the controller/handler from the signed-in user's roles. Someone holding both roles is treated as HR (same precedent as the daily attendance report: "the HR copy alone").
2. **Gate.** `AssistantController` admits HR Administrator and Manager. Employee and System Administrator are refused as before. Client: `ASSISTANT_ROLES` adds `Manager`; sidebar shows **Assistant** for a Manager (MY TEAM section, last item) — `Sidebar.test.tsx` pins it.
3. **Scope.** A Manager's reach is `ManagerAccessScopeResolver.ManagedDepartmentIds` (profile department plus `UserDepartment` rows), as on their pages. An empty set answers no data. **Department-less leave and timesheets are HR's reach only**: every place the HR tools pass `isHrAdministrator: true` / `IsHrAdministrator = true` must pass it from the caller's role (false for a Manager). The caller's own row is left out of "team" lists exactly as the Manager's own pages leave it out; approvals never include the caller's own leave or timesheet.
4. **Per-role tool sets.** Every intent and tool declares which roles may use it. Manager gets: pending approvals (**manager stage only**: Pending leave on types that ask the manager, and Submitted/Resubmitted timesheets in their department that they review — never the HR stage, never their own), away today, away next week, low balances, one person's balance, attendance issues (late / not checked in / over break), timesheets missing, project hours, list projects, person leave history, person timesheets, headcount (their departments), leave taken by type. **Not** birthdays/anniversaries (no Manager page shows them: least privilege). HR keeps all fourteen.
5. **Same queries as the Manager's pages.** Where an HR intent reads an HR-shaped query (`GetCompanyAttendance`, HR approval queue), the Manager variant reuses what the Manager's own pages use (team attendance, team leave, team timesheets, `TimesheetReviewRule`/`ManagerAvailability` for who reviews) so an answer cannot disagree with the page.
6. **Prompt and copy.** The system prompt states the caller's role and that data is for "your team/departments". Suggestion chips, greeting ("Hi {name}. I can tell you what's waiting for you, who in your team is away, whose balance is low, who's late today and whose timesheet is missing.") and the Guardrails lines on the page are per role. The keyword matcher only matches intents the role may use; "I can't answer that yet" lists only the role's capabilities.
7. **Rate limit, history cap, privacy** unchanged. The privacy line (HR data goes to Anthropic in Claude mode) already covers Manager data.

## Approaches considered

A. One assistant, role-aware (chosen): one controller, one page, tools and intents carry a role set; scope inputs derived from the caller's role. Least duplication, one place to keep reach rules.
B. A second controller/page/handler for Managers: copies the whole stack; two places to keep the reach rules in step — rejected.
C. Give Managers the HR assistant unchanged: leaks department-less rows and HR-stage data — rejected.

## Left to the builder

Names of the role enum/members; how intents declare roles (an interface property with default `Hr`); exact Manager queries per intent as long as they are the Manager pages' own; test layout.

## Testing

Every Manager-capable tool/intent: a Manager-caller test showing (a) their department's data appears, (b) another department's does not, (c) a department-less row does not, (d) the caller's own row/approval is excluded where the pages exclude it, (e) empty department set answers nothing. HR tests keep passing unchanged. Controller gate: Manager allowed, Employee and System Administrator refused. Role-less tool use is refused server-side even if the model asks for a name outside its role's list. Client: `AssistantPage`/`Sidebar` tests for the Manager (chips, greeting, guardrail copy, sidebar entry) and that an Employee has neither.
