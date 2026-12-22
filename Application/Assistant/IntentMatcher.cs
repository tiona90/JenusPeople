using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace Application.Assistant;

/// <summary>
/// Keyword intent matching — the seam a language model could replace later.
/// Pure: no clock, no database.
/// </summary>
public static class IntentMatcher
{
    public static string Normalise(string text)
    {
        if (string.IsNullOrEmpty(text)) return string.Empty;

        var sb = new StringBuilder(text.Length);
        foreach (var ch in text.Normalize(NormalizationForm.FormD))
        {
            if (CharUnicodeInfo.GetUnicodeCategory(ch) == UnicodeCategory.NonSpacingMark) continue;
            if (ch == '\'' || ch == '’') continue;
            sb.Append(char.IsLetterOrDigit(ch) ? char.ToLowerInvariant(ch) : ' ');
        }
        return Regex.Replace(sb.ToString(), @"\s+", " ").Trim();
    }

    public static IntentMatch? Match(string message, IReadOnlyList<IntentDefinition> definitions)
    {
        var normalised = Normalise(message);
        if (normalised.Length == 0) return null;
        var padded = " " + normalised + " ";

        IntentDefinition? best = null;
        var bestScore = 0;
        foreach (var definition in definitions)
        {
            var score = 0;
            foreach (var keyword in definition.Keywords)
                if (keyword.Length > 0 && padded.Contains(" " + keyword + " ", StringComparison.Ordinal))
                    score += keyword.Count(c => c == ' ') + 1;

            if (score > bestScore) { best = definition; bestScore = score; }
        }

        if (best is null) return null;
        return new IntentMatch(best.Id, best.TakesPersonName ? ExtractName(normalised) : null);
    }

    private static readonly Regex[] NamePatterns =
    [
        new(@"how many days does (.+) have", RegexOptions.Compiled),
        new(@"does (.+) days left", RegexOptions.Compiled),
        new(@"balance (?:for|of) (.+)", RegexOptions.Compiled),
        new(@"(.+?)s? balance", RegexOptions.Compiled),
        new(@"days (?:left|remaining) (?:for|of) (.+)", RegexOptions.Compiled),
    ];

    private static readonly HashSet<string> LeadingFiller =
        ["whats", "what", "show", "me", "get", "check", "tell", "the", "leave"];

    private static string? ExtractName(string normalised)
    {
        foreach (var pattern in NamePatterns)
        {
            var m = pattern.Match(normalised);
            if (!m.Success) continue;

            var words = m.Groups[1].Value.Split(' ', StringSplitOptions.RemoveEmptyEntries).ToList();
            while (words.Count > 0 && LeadingFiller.Contains(words[0])) words.RemoveAt(0);
            while (words.Count > 0 && words[^1] is "left" or "remaining") words.RemoveAt(words.Count - 1);
            if (words.Count > 0) return string.Join(' ', words);
        }
        return null;
    }
}
