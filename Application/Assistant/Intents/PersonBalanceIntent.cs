using Application.Assistant.Support;
using Application.EmployeeProfiles.Queries;
using MediatR;

namespace Application.Assistant.Intents;

/// <summary>One named person's days left, among people in the caller's departments.</summary>
public sealed class PersonBalanceIntent(ISender sender) : IAssistantIntent
{
    public IntentDefinition Definition => HrIntentDefinitions.PersonBalance;

    public async Task<AssistantAnswer> RunAsync(AssistantCaller caller, string? argument, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(argument))
            return new AssistantAnswer(Definition.Id, "Whose balance? Try “How many days does Maria have left?”", [], []);

        var profiles = await sender.Send(new GetEmployeeProfileList.Query
        {
            RequestingUserId = caller.UserId,
            IsManager = true,
            NowUtc = caller.NowUtc,
        }, ct);

        // Every word asked for must start one of the name's words, or do so once a trailing
        // s is dropped ("marias" typed without its apostrophe still finds "Maria"); accents
        // are folded by Normalise.
        var wanted = IntentMatcher.Normalise(argument).Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var found = profiles
            .Where(p => p.DepartmentId is not null)
            .Where(p =>
            {
                var words = IntentMatcher.Normalise(p.DisplayName).Split(' ', StringSplitOptions.RemoveEmptyEntries);
                return wanted.Length > 0 && wanted.All(w => words.Any(n => n.StartsWith(w, StringComparison.Ordinal)
                    || (w.Length > 1 && w.EndsWith('s') && n.StartsWith(w[..^1], StringComparison.Ordinal))));
            })
            .OrderBy(p => p.DisplayName)
            .ToList();

        if (found.Count == 0)
            return new AssistantAnswer(Definition.Id, $"I couldn't find anyone called {argument} in your departments.", [], []);

        var items = found.Select(p => new AssistantItem(
            p.DisplayName,
            $"{BalanceWatch.Days(p.LeaveBalance)} of {BalanceWatch.Days(p.CurrentYearEntitlement)} days left",
            null)).ToList();
        var text = found.Count == 1
            ? $"{found[0].DisplayName} has {BalanceWatch.Days(found[0].LeaveBalance)} days left."
            : $"I found {found.Count} people called {argument}:";
        return new AssistantAnswer(Definition.Id, text, items, []);
    }
}
