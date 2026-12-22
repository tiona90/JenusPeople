namespace Domain.Interfaces;

/// <summary>A language model the HR Assistant can ask. Implemented in Infrastructure; the loop lives in Application.</summary>
public interface IAssistantModel
{
    /// <summary>False when no key is configured: the assistant then stays on the keyword matcher.</summary>
    bool IsConfigured { get; }

    Task<ModelTurn> CompleteAsync(ModelRequest request, CancellationToken ct);
}

public sealed record ModelRequest(string System, IReadOnlyList<ModelMessage> Messages, IReadOnlyList<ModelTool> Tools);

public abstract record ModelMessage;

/// <summary>Plain text from the user or the assistant (<c>Role</c> is "user" or "assistant").</summary>
public sealed record ModelTextMessage(string Role, string Text) : ModelMessage;

/// <summary>The model's own previous turn, sent back unchanged (thinking and tool-use blocks must round-trip).</summary>
public sealed record ModelEchoMessage(object Echo) : ModelMessage;

/// <summary>The results of every tool the previous turn called.</summary>
public sealed record ModelToolResultsMessage(IReadOnlyList<ModelToolResult> Results) : ModelMessage;

public sealed record ModelToolResult(string ToolUseId, string Content, bool IsError);

public sealed record ModelTool(string Name, string Description, string InputSchemaJson);

public sealed record ModelToolCall(string Id, string Name, string ArgumentsJson);

/// <summary><c>Echo</c> is opaque: the loop appends it to the next request without inspecting it.</summary>
public sealed record ModelTurn(string? Text, IReadOnlyList<ModelToolCall> ToolCalls, bool Refused, object Echo);
