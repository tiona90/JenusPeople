namespace Application.Assistant;

/// <summary>One row of an answer: a person or request, with an optional client route.</summary>
public sealed record AssistantItem(string Title, string? Subtitle, string? Link);

public sealed record AssistantAnswer(string Intent, string Text, List<AssistantItem> Items, List<string> Suggestions);

/// <summary>
/// Which assistant the caller is using. Resolved on the server from the signed-in
/// user's roles (<c>AssistantController</c>), never read from the request body or
/// the model. Someone holding both roles is <see cref="Hr"/>, as in the daily
/// attendance report.
/// </summary>
public enum AssistantRole { Hr = 0, Manager = 1 }

/// <summary>The role sets an intent or tool is offered to.</summary>
public static class AssistantRoleSets
{
    public static readonly IReadOnlyList<AssistantRole> HrOnly = [AssistantRole.Hr];
    public static readonly IReadOnlyList<AssistantRole> HrAndManager = [AssistantRole.Hr, AssistantRole.Manager];
}

/// <summary>
/// Who is asking and when. <c>ProfileId</c> is null for an account with no employee profile.
/// <c>Role</c> decides reach: a Manager never reaches department-less rows, which are HR's alone.
/// </summary>
public sealed record AssistantCaller(string UserId, string? ProfileId, DateTime NowUtc, AssistantRole Role = AssistantRole.Hr)
{
    public bool IsHr => Role == AssistantRole.Hr;
}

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

    /// <summary>The roles that may use this intent; HR alone unless it says otherwise.</summary>
    IReadOnlyList<AssistantRole> Roles => AssistantRoleSets.HrOnly;
    Task<AssistantAnswer> RunAsync(AssistantCaller caller, string? argument, CancellationToken ct);
}

public sealed record IntentMatch(string IntentId, string? Argument);

public sealed record HistoryTurnDto(string Role, string Text);

public sealed record AskAssistantRequest(string Message, List<HistoryTurnDto>? History = null);

public sealed record AssistantStatusDto(bool Claude);
