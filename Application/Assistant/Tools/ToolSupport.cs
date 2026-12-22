using System.Globalization;
using System.Text.Json;
using Application.EmployeeProfiles.DTOs;
using Application.EmployeeProfiles.Queries;
using MediatR;

namespace Application.Assistant.Tools;

/// <summary>
/// The argument reading and person lookup the Claude-only tools share, so each one
/// refuses a wrong-typed argument and hides an out-of-reach person the same way
/// <see cref="ProjectHoursTool"/> does.
/// </summary>
internal static class ToolSupport
{
    public const int MaxItems = 50;

    public static AssistantAnswer Answer(string tool, string text) => new(tool, text, [], []);

    public static AssistantAnswer MustBeText(string tool, string name) => Answer(tool, $"`{name}` must be text.");

    public static AssistantAnswer MustBeNumber(string tool, string name) => Answer(tool, $"`{name}` must be a whole number.");

    public static string PersonNotFound(string person) => $"I couldn't find anyone called {person} in your departments.";

    public static string Hours(decimal h) => h.ToString("0.##", CultureInfo.InvariantCulture);

    public static string Days(decimal d) => d.ToString("0.##", CultureInfo.InvariantCulture);

    public static bool TryParseDate(string s, out DateOnly d) =>
        DateOnly.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out d);

    /// <summary>False only when the property is present with a non-string, non-null value; absent, null and blank give a null <paramref name="value"/>.</summary>
    public static bool TryReadString(JsonElement args, string name, out string? value)
    {
        value = null;
        if (args.ValueKind != JsonValueKind.Object || !args.TryGetProperty(name, out var p)) return true;
        if (p.ValueKind == JsonValueKind.Null) return true;
        if (p.ValueKind != JsonValueKind.String) return false;
        var s = p.GetString();
        value = string.IsNullOrWhiteSpace(s) ? null : s.Trim();
        return true;
    }

    /// <summary>False when the property is present and is not a whole JSON number (a numeric string is refused too); absent and null give a null <paramref name="value"/>.</summary>
    public static bool TryReadInt(JsonElement args, string name, out int? value)
    {
        value = null;
        if (args.ValueKind != JsonValueKind.Object || !args.TryGetProperty(name, out var p)) return true;
        if (p.ValueKind == JsonValueKind.Null) return true;
        if (p.ValueKind != JsonValueKind.Number || !p.TryGetInt32(out var i)) return false;
        value = i;
        return true;
    }

    /// <summary>
    /// The people in <paramref name="departments"/> whose name matches every word of
    /// <paramref name="person"/> by prefix — the approach <see cref="ProjectHoursTool"/> uses.
    /// </summary>
    public static async Task<List<EmployeeProfileDto>> FindPeopleAsync(
        ISender sender, AssistantCaller caller, IReadOnlyList<int> departments, string person, CancellationToken ct,
        bool includeCaller = false)
    {
        var profiles = await sender.Send(new GetEmployeeProfileList.Query
        {
            RequestingUserId = caller.UserId,
            IsManager = true,
            NowUtc = caller.NowUtc,
        }, ct);
        // A Manager's team lists leave their own row out, as their pages do. The aggregate
        // tools (department totals that include the caller) pass includeCaller.
        if (!caller.IsHr && !includeCaller) profiles = profiles.Where(p => p.UserId != caller.UserId).ToList();
        var terms = IntentMatcher.Normalise(person).Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var found = profiles
            .Where(p => p.DepartmentId is not null && departments.Contains(p.DepartmentId.Value))
            .Where(p =>
            {
                var words = IntentMatcher.Normalise(p.DisplayName).Split(' ', StringSplitOptions.RemoveEmptyEntries);
                return terms.Length > 0 && terms.All(t => words.Any(w => w.StartsWith(t, StringComparison.Ordinal)));
            })
            .ToList();
        if (found.Count > 1)
        {
            var wanted = string.Join(" ", terms);
            var exact = found.Where(p => string.Join(" ", IntentMatcher.Normalise(p.DisplayName).Split(' ', StringSplitOptions.RemoveEmptyEntries)) == wanted).ToList();
            if (exact.Count == 1) return exact;
        }
        return found;
    }

    public static AssistantAnswer WhichPerson(string tool, string person, List<EmployeeProfileDto> matches) =>
        new(tool, $"More than one person matches {person} — which one?{(matches.Count > 25 ? $" (25 shown, and {matches.Count - 25} more)" : "")}",
            matches.Select(m => m.DisplayName).OrderBy(n => n, StringComparer.CurrentCulture).Take(25)
                .Select(n => new AssistantItem(n, null, null)).ToList(), []);

    /// <summary>The plain count line a capped list ends with, empty when nothing was cut.</summary>
    public static string More(int total) => total > MaxItems ? $" (showing the first {MaxItems} of {total})" : "";
}
