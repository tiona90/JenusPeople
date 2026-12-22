namespace Application.Assistant.Claude;

/// <summary>Configuration section <c>Assistant:Claude</c>. Without an <see cref="ApiKey"/> the assistant stays on the keyword matcher.</summary>
public sealed class AssistantClaudeOptions
{
    public const string SectionName = "Assistant:Claude";

    public string? ApiKey { get; set; }
    public string Model { get; set; } = "claude-sonnet-5-5";
    public string Effort { get; set; } = "low";
    public int MaxToolRounds { get; set; } = 6;
    public int MaxOutputTokens { get; set; } = 1024;
    public int TimeoutSeconds { get; set; } = 45;

    public bool Enabled => !string.IsNullOrWhiteSpace(ApiKey);
}
