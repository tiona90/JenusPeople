using System.Text.RegularExpressions;

namespace Application.Teams;

/// <summary>What somebody asked the bot to do, typed or pressed.</summary>
public enum TeamsCommandKind
{
    Help,
    Status,
    CheckIn,
    CheckOut,
    StartBreak,
    EndBreak,
}

/// <summary>
/// Reads a typed message or a card button's verb. Typed text is matched loosely —
/// people write "checkin", "Check in!", "back from lunch" — and anything it does
/// not recognise is <see cref="TeamsCommandKind.Help"/>, never a guess at an action:
/// an attendance event written by a misread message is a wrong record somebody has
/// to ask HR to correct.
/// </summary>
public static partial class TeamsCommand
{
    // Card button verbs (Action.Execute). The card builder and the parser share them.
    public const string StatusVerb = "status";
    public const string CheckInVerb = "checkIn";
    public const string CheckOutVerb = "checkOut";
    public const string StartBreakVerb = "startBreak";
    public const string EndBreakVerb = "endBreak";

    public static TeamsCommandKind FromVerb(string? verb) => verb switch
    {
        CheckInVerb => TeamsCommandKind.CheckIn,
        CheckOutVerb => TeamsCommandKind.CheckOut,
        StartBreakVerb => TeamsCommandKind.StartBreak,
        EndBreakVerb => TeamsCommandKind.EndBreak,
        StatusVerb => TeamsCommandKind.Status,
        _ => TeamsCommandKind.Help,
    };

    public static TeamsCommandKind FromText(string? text)
    {
        var words = Normalize(text);
        if (words.Length == 0) return TeamsCommandKind.Help;

        // Order matters: "end break" and "back from break" mention "break" too.
        if (words is "back" || words.StartsWith("back ") || words.Contains("end break") || words.Contains("end my break")
            || words is "resume" || words.Contains("break over") || words.Contains("im back"))
            return TeamsCommandKind.EndBreak;
        if (words.Contains("break") || words.Contains("lunch") || words is "pause")
            return TeamsCommandKind.StartBreak;
        if (words.Contains("check out") || words.Contains("checkout") || words.Contains("sign out")
            || words is "out" or "done for today" or "finished for today")
            return TeamsCommandKind.CheckOut;
        if (words.Contains("check in") || words.Contains("checkin") || words.Contains("sign in")
            || words is "in")
            return TeamsCommandKind.CheckIn;
        if (words is "status" or "today" or "where am i" or "state")
            return TeamsCommandKind.Status;
        return TeamsCommandKind.Help;
    }

    // Teams wraps an @mention of the bot in <at>…</at> and may add HTML; both go,
    // then everything but letters and spaces.
    private static string Normalize(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return string.Empty;
        var stripped = MentionPattern().Replace(text, " ");
        stripped = TagPattern().Replace(stripped, " ");
        stripped = NonLetterPattern().Replace(stripped.ToLowerInvariant(), "");
        return SpacePattern().Replace(stripped, " ").Trim();
    }

    [GeneratedRegex("<at>.*?</at>", RegexOptions.IgnoreCase)]
    private static partial Regex MentionPattern();

    [GeneratedRegex("<[^>]+>")]
    private static partial Regex TagPattern();

    [GeneratedRegex("[^a-z ]")]
    private static partial Regex NonLetterPattern();

    [GeneratedRegex("\\s+")]
    private static partial Regex SpacePattern();
}
