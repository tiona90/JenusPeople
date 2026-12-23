using System.Text.Json.Nodes;
using Application.Attendance.DTOs;
using Application.Attendance.Support;

namespace Application.Teams;

/// <summary>
/// The one card the bot shows: today's attendance and the buttons that make sense
/// from it. Built from the same <see cref="TodayStateDto"/> the topbar widget reads,
/// so the card and the app cannot disagree about whether somebody is checked in.
///
/// Buttons are Adaptive Card <c>Action.Execute</c> (Universal Actions): Teams posts
/// the verb back as an <c>adaptiveCard/action</c> invoke and replaces the card with
/// the one the bot answers, so a press updates the card in place instead of adding
/// a message. That needs schema 1.4.
/// </summary>
public static class TeamsAttendanceCard
{
    public const string Version = "1.4";

    /// <param name="notice">A line above the status: the outcome of what was just pressed, or why a reminder was sent.</param>
    /// <param name="noticeIsProblem">Renders the notice as a warning (a refused action) rather than a confirmation.</param>
    public static JsonObject Build(TodayStateDto today, WorkingDaySchedule schedule, string? notice = null, bool noticeIsProblem = false)
    {
        var body = new JsonArray
        {
            Text("Attendance", size: "Medium", weight: "Bolder"),
        };

        if (!string.IsNullOrWhiteSpace(notice))
        {
            var line = Text(notice, wrap: true);
            line["color"] = noticeIsProblem ? "Attention" : "Good";
            body.Add(line);
        }

        body.Add(Text(StatusLine(today, schedule), wrap: true, isSubtle: true));

        var facts = new JsonArray();
        if (today.WorkedMinutes > 0 || today.Status is "in" or "break" or "done")
            facts.Add(Fact("Worked", Duration(today.WorkedMinutes)));
        if (today.TotalBreakMinutes > 0)
            facts.Add(Fact("Breaks", Duration(today.TotalBreakMinutes)));
        if (facts.Count > 0)
            body.Add(new JsonObject { ["type"] = "FactSet", ["facts"] = facts });

        var actions = new JsonArray();
        foreach (var (title, verb, positive) in ButtonsFor(today.Status))
            actions.Add(Execute(title, verb, positive));
        actions.Add(Execute("Refresh", TeamsCommand.StatusVerb, positive: false));

        return new JsonObject
        {
            ["type"] = "AdaptiveCard",
            ["$schema"] = "http://adaptivecards.io/schemas/adaptive-card.json",
            ["version"] = Version,
            ["body"] = body,
            ["actions"] = actions,
        };
    }

    /// <summary>The card for a message that is not about today's state (no account, a deactivated one, help).</summary>
    public static JsonObject Message(string text, bool isProblem = false)
    {
        var line = Text(text, wrap: true);
        if (isProblem) line["color"] = "Attention";
        return new JsonObject
        {
            ["type"] = "AdaptiveCard",
            ["$schema"] = "http://adaptivecards.io/schemas/adaptive-card.json",
            ["version"] = Version,
            ["body"] = new JsonArray { Text("Jenus People", weight: "Bolder"), line },
        };
    }

    /// <summary>
    /// The day's next moves, in the order the topbar widget offers them. After a
    /// check-out the day can be reopened — <c>CheckIn</c> starts a new session for
    /// somebody called back — so that button stays.
    /// </summary>
    public static IReadOnlyList<(string Title, string Verb, bool Positive)> ButtonsFor(string status) => status switch
    {
        "in" => [("Start break", TeamsCommand.StartBreakVerb, false), ("Check out", TeamsCommand.CheckOutVerb, true)],
        "break" => [("End break", TeamsCommand.EndBreakVerb, true)],
        "done" => [("Check in again", TeamsCommand.CheckInVerb, false)],
        _ => [("Check in", TeamsCommand.CheckInVerb, true)],
    };

    public static string StatusLine(TodayStateDto today, WorkingDaySchedule schedule) => today.Status switch
    {
        "in" when today.CheckInAt is { } at => $"Checked in since {Clock(at, schedule)}.",
        "break" when today.OnBreakSince is { } since => $"On a break since {Clock(since, schedule)}.",
        "done" when today.CheckOutAt is { } at => $"Checked out at {Clock(at, schedule)}.",
        "in" => "Checked in.",
        "break" => "On a break.",
        "done" => "Checked out.",
        _ => "You haven't checked in today.",
    };

    public static string Clock(DateTime utc, WorkingDaySchedule schedule) =>
        schedule.LocalTimeOf(utc).ToString("HH:mm");

    public static string Duration(int minutes)
    {
        if (minutes < 60) return $"{minutes}m";
        var h = minutes / 60;
        var m = minutes % 60;
        return m == 0 ? $"{h}h" : $"{h}h {m}m";
    }

    private static JsonObject Text(string text, string? size = null, string? weight = null, bool wrap = false, bool isSubtle = false)
    {
        var block = new JsonObject { ["type"] = "TextBlock", ["text"] = text };
        if (size is not null) block["size"] = size;
        if (weight is not null) block["weight"] = weight;
        if (wrap) block["wrap"] = true;
        if (isSubtle) block["isSubtle"] = true;
        return block;
    }

    private static JsonObject Fact(string title, string value) => new() { ["title"] = title, ["value"] = value };

    private static JsonObject Execute(string title, string verb, bool positive)
    {
        var action = new JsonObject { ["type"] = "Action.Execute", ["title"] = title, ["verb"] = verb };
        if (positive) action["style"] = "positive";
        return action;
    }
}
