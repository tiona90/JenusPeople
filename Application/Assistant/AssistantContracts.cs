namespace Application.Assistant;

/// <summary>One row of an answer: a person or request, with an optional client route.</summary>
public sealed record AssistantItem(string Title, string? Subtitle, string? Link);

public sealed record AssistantAnswer(string Intent, string Text, List<AssistantItem> Items, List<string> Suggestions);

/// <summary>Who is asking and when. <c>ProfileId</c> is null for an account with no employee profile.</summary>
public sealed record AssistantCaller(string UserId, string? ProfileId, DateTime NowUtc);

/// <summary>
/// What an intent answers. <c>Keywords</c> are written already normalised
/// (<see cref="IntentMatcher.Normalise"/>). <c>Description</c> is what a future
/// model tool description would say.
/// </summary>
public sealed record IntentDefinition(
    string Id,
    string Description,
    string Suggestion,
    IReadOnlyList<string> Keywords,
    bool TakesPersonName);

public interface IAssistantIntent
{
    IntentDefinition Definition { get; }
    Task<AssistantAnswer> RunAsync(AssistantCaller caller, string? argument, CancellationToken ct);
}

public sealed record IntentMatch(string IntentId, string? Argument);

public sealed record HistoryTurnDto(string Role, string Text);

public sealed record AskAssistantRequest(string Message, List<HistoryTurnDto>? History = null);

public sealed record AssistantStatusDto(bool Claude);
