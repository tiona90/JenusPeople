using System.Text.Json;
using Domain.Interfaces;
using Microsoft.Extensions.Options;

namespace Application.Assistant.Claude;

public sealed record HistoryTurn(string Role, string Text);

/// <summary>
/// The tool loop. Throws only <see cref="OperationCanceledException"/> (timeout) or the model's own
/// exceptions; the caller turns those into the keyword fallback.
/// </summary>
public sealed class ClaudeAssistant
{
    public const string NoAnswerText = "I can't help with that one. I can tell you:";
    public const string GaveUpText = "I couldn't work that out. Try asking in a simpler way.";
    public const int MaxHistoryTurns = 10;
    public const int MaxItems = 25;

    /// <summary>Most items of one tool result sent back to the model; the rest are summarised as a count.</summary>
    public const int MaxModelItems = 50;

    private readonly IAssistantModel _model;
    private readonly Dictionary<string, IAssistantTool> _tools;
    private readonly AssistantClaudeOptions _options;

    public ClaudeAssistant(IAssistantModel model, IEnumerable<IAssistantTool> tools, IOptions<AssistantClaudeOptions> options)
    {
        _model = model;
        _tools = tools.ToDictionary(t => t.Definition.Name, StringComparer.Ordinal);
        _options = options.Value;
    }

    public async Task<AssistantAnswer?> AnswerAsync(
        AssistantCaller caller, string message, IReadOnlyList<HistoryTurn> history, CancellationToken ct)
    {
        var messages = new List<ModelMessage>();
        foreach (var turn in history.TakeLast(MaxHistoryTurns))
            messages.Add(new ModelTextMessage(turn.Role, turn.Text));
        messages.Add(new ModelTextMessage("user", message));

        var system = AssistantSystemPrompt.Build(caller.Role, caller.NowUtc);
        var definitions = _tools.Values.Where(t => t.Roles.Contains(caller.Role)).Select(t => t.Definition).ToList();
        var items = new List<AssistantItem>();

        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(TimeSpan.FromSeconds(Math.Max(1, _options.TimeoutSeconds)));

        for (var round = 0; round < _options.MaxToolRounds; round++)
        {
            var turn = await _model.CompleteAsync(new ModelRequest(system, messages.ToArray(), definitions), cts.Token);

            if (turn.ToolCalls.Count == 0)
            {
                var text = turn.Refused || string.IsNullOrWhiteSpace(turn.Text) ? NoAnswerText : turn.Text!.Trim();
                return Build(text, items);
            }

            messages.Add(new ModelEchoMessage(turn.Echo));
            var results = new List<ModelToolResult>();
            foreach (var call in turn.ToolCalls)
                results.Add(await RunToolAsync(caller, call, items, cts.Token));
            messages.Add(new ModelToolResultsMessage(results));
        }

        return Build(GaveUpText, items);
    }

    private async Task<ModelToolResult> RunToolAsync(
        AssistantCaller caller, ModelToolCall call, List<AssistantItem> items, CancellationToken ct)
    {
        // A name outside the caller's role is refused like an unknown one: the model is only
        // offered its role's tools, but it can still ask for any name, and no data may come back.
        if (!_tools.TryGetValue(call.Name, out var tool) || !tool.Roles.Contains(caller.Role))
            return new ModelToolResult(call.Id, $"There is no tool called '{call.Name}'.", true);
        try
        {
            using var doc = JsonDocument.Parse(string.IsNullOrWhiteSpace(call.ArgumentsJson) ? "{}" : call.ArgumentsJson);
            var answer = await tool.RunAsync(caller, doc.RootElement.Clone(), ct);
            items.AddRange(answer.Items);
            return new ModelToolResult(call.Id, Serialise(answer), false);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            return new ModelToolResult(call.Id, $"The tool failed: {ex.GetType().Name}. Check the arguments.", true);
        }
    }

    private static string Serialise(AssistantAnswer answer)
    {
        var items = answer.Items.Take(MaxModelItems).Select(i => new { i.Title, Subtitle = (string?)i.Subtitle }).ToList();
        var remaining = answer.Items.Count - items.Count;
        if (remaining > 0) items.Add(new { Title = $"and {remaining} more", Subtitle = (string?)null });
        return JsonSerializer.Serialize(new { summary = answer.Text, items });
    }

    private static AssistantAnswer Build(string text, List<AssistantItem> items)
    {
        var distinct = items
            .DistinctBy(i => (i.Title, i.Link))
            .Take(MaxItems)
            .ToList();
        return new AssistantAnswer("claude", text, distinct, new List<string>());
    }
}
