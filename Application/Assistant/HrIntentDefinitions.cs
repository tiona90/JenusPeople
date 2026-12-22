namespace Application.Assistant;

/// <summary>
/// The seven HR intents' definitions, in registration order. Each intent class
/// returns its own from <c>Definition</c>. Keywords are normalised (lower case,
/// no diacritics or apostrophes, single spaces); a keyword scores its word count,
/// so a longer phrase outweighs a loose single word.
/// </summary>
public static class HrIntentDefinitions
{
    public static readonly IntentDefinition PendingApprovals = new(
        "pending-approvals",
        "Leave requests and timesheets waiting for the HR administrator's decision.",
        "What's waiting for my approval?",
        ["waiting for my approval", "waiting for approval", "pending approvals", "pending approval",
         "pending requests", "approvals", "approval", "to approve"],
        false);

    public static readonly IntentDefinition AwayToday = new(
        "away-today",
        "Who is on approved leave today.",
        "Who's away today?",
        ["away today", "on leave today", "on leave", "out today", "off today", "away", "whos out"],
        false);

    public static readonly IntentDefinition AwayNextWeek = new(
        "away-next-week",
        "Who is on approved leave during the coming Monday-to-Sunday week.",
        "Who's away next week?",
        ["away next week", "on leave next week", "out next week", "off next week", "next week"],
        false);

    public static readonly IntentDefinition LowBalances = new(
        "low-balances",
        "Employees whose remaining annual leave is low.",
        "Whose leave balance is low?",
        ["leave balance is low", "balance is low", "low balance", "low balances", "low on leave",
         "running out of leave", "running out of days", "running out", "almost out of leave"],
        false);

    public static readonly IntentDefinition AttendanceIssues = new(
        "attendance-issues",
        "Today's attendance problems: late, not checked in or over their break.",
        "Who's late today?",
        ["late today", "hasnt checked in", "not checked in", "havent checked in", "checked in",
         "attendance issues", "attendance problems", "late", "no show"],
        false);

    public static readonly IntentDefinition TimesheetsMissing = new(
        "timesheets-missing",
        "Employees who owe a timesheet for the most recent week past its deadline.",
        "Who hasn't submitted their timesheet?",
        ["missing timesheets", "missing timesheet", "hasnt submitted", "havent submitted",
         "not submitted", "overdue timesheets", "timesheets", "timesheet"],
        false);

    public static readonly IntentDefinition PersonBalance = new(
        "person-balance",
        "One employee's remaining annual leave; takes the person's name.",
        "How many days does Maria have left?",
        ["how many days", "days left", "days remaining", "balance for", "balance of", "balance"],
        true);

    public static readonly IReadOnlyList<IntentDefinition> All =
    [
        PendingApprovals, AwayToday, AwayNextWeek, LowBalances, AttendanceIssues, TimesheetsMissing, PersonBalance,
    ];
}
