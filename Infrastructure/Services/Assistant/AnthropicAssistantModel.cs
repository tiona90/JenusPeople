using System.Text.Json;
using Anthropic;
using Anthropic.Exceptions;
using Anthropic.Models.Messages;
using Domain.Interfaces;
using Microsoft.Extensions.Options;

namespace Infrastructure.Services.Assistant;

/// <summary>
/// Configuration section <c>Assistant:Claude</c>, read here as well as by the Application's
/// own options class: Infrastructure references Domain only, so it cannot share that type.
/// </summary>
public sealed class AnthropicAssistantOptions
{
    public const string SectionName = "Assistant:Claude";

    public string? ApiKey { get; set; }
    public string Model { get; set; } = "claude-sonnet-5-5";
    public string Effort { get; set; } = "low";
    public int MaxOutputTokens { get; set; } = 1024;
    public int TimeoutSeconds { get; set; } = 45;
}

/// <summary>
/// The only code that talks to Anthropic. The loop, the tools and the fallback live in
/// Application; this maps the neutral request to the Messages API and the reply back.
/// </summary>
public sealed class AnthropicAssistantModel : IAssistantModel
{
    private readonly AnthropicAssistantOptions _options;
    private readonly Lazy<AnthropicClient> _client;

    public AnthropicAssistantModel(IOptions<AnthropicAssistantOptions> options)
    {
        _options = options.Value;
        _client = new Lazy<AnthropicClient>(() => new AnthropicClient
        {
            ApiKey = _options.ApiKey,
            // Never shorter than the loop's own cap, with headroom for the one retry.
            Timeout = TimeSpan.FromSeconds(Math.Max(_options.TimeoutSeconds, 45) + 15),
            MaxRetries = 0,
        });
    }

    public bool IsConfigured => !string.IsNullOrWhiteSpace(_options.ApiKey);

    public async Task<ModelTurn> CompleteAsync(ModelRequest request, CancellationToken ct)
    {
        if (!IsConfigured) throw new InvalidOperationException("No assistant model is configured.");

        var parameters = AnthropicRequestMapper.ToParams(request, _options);
        Message response;
        try
        {
            response = await _client.Value.Messages.Create(parameters, ct);
        }
        catch (Exception ex) when (ex is Anthropic5xxException or AnthropicRateLimitException)
        {
            await Task.Delay(TimeSpan.FromSeconds(1), ct);
            response = await _client.Value.Messages.Create(parameters, ct);
        }
        return AnthropicRequestMapper.ToTurn(response);
    }
}

/// <summary>Pure mapping between the neutral contract and the SDK's types (public so tests can reach it).</summary>
public static class AnthropicRequestMapper
{
    public static MessageCreateParams ToParams(ModelRequest request, AnthropicAssistantOptions options)
    {
        // No Thinking (omitting it is the only valid choice on Sonnet 5.5), no ToolChoice (auto),
        // no Temperature/TopP/TopK: each of those is an HTTP 400 on this model.
        return new MessageCreateParams
        {
            Model = options.Model,
            MaxTokens = options.MaxOutputTokens,
            System = request.System,
            OutputConfig = new OutputConfig { Effort = ParseEffort(options.Effort) },
            Tools = request.Tools.Select(t => (ToolUnion)ToTool(t)).ToList(),
            Messages = ToMessages(request.Messages),
        };
    }

    public static Effort ParseEffort(string? effort) => effort?.Trim().ToLowerInvariant() switch
    {
        "medium" => Effort.Medium,
        "high" => Effort.High,
        "max" => Effort.Max,
        _ => Effort.Low,
    };

    public static Tool ToTool(ModelTool tool)
    {
        using var doc = JsonDocument.Parse(tool.InputSchemaJson);
        var properties = new Dictionary<string, JsonElement>();
        if (doc.RootElement.TryGetProperty("properties", out var props) && props.ValueKind == JsonValueKind.Object)
        {
            foreach (var p in props.EnumerateObject()) properties[p.Name] = p.Value.Clone();
        }
        var required = new List<string>();
        if (doc.RootElement.TryGetProperty("required", out var req) && req.ValueKind == JsonValueKind.Array)
        {
            required.AddRange(req.EnumerateArray().Select(e => e.GetString()!));
        }
        return new Tool
        {
            Name = tool.Name,
            Description = tool.Description,
            InputSchema = new() { Properties = properties, Required = required },
        };
    }

    public static List<MessageParam> ToMessages(IReadOnlyList<ModelMessage> messages)
    {
        var result = new List<MessageParam>();
        foreach (var message in messages)
        {
            switch (message)
            {
                case ModelTextMessage { Role: "assistant" } text:
                    result.Add(new AssistantMessageParam { Content = text.Text });
                    break;
                case ModelTextMessage text:
                    result.Add(new UserMessageParam { Content = text.Text });
                    break;
                case ModelEchoMessage echo:
                    result.Add(new AssistantMessageParam { Content = (List<ContentBlockParam>)echo.Echo });
                    break;
                case ModelToolResultsMessage results:
                    result.Add(new UserMessageParam
                    {
                        Content = results.Results
                            .Select(r => (ContentBlockParam)new ToolResultBlockParam
                            {
                                ToolUseID = r.ToolUseId,
                                Content = r.Content,
                                IsError = r.IsError,
                            })
                            .ToList(),
                    });
                    break;
            }
        }
        return result;
    }

    public static ModelTurn ToTurn(Message response)
    {
        // The stop reason first: a refusal carries no usable content.
        var echo = response.Content.Select(b => new ContentBlockParam(b.Json)).ToList();
        if (response.StopReason == "refusal") return new ModelTurn(null, [], true, echo);

        var texts = new List<string>();
        var calls = new List<ModelToolCall>();
        foreach (var block in response.Content)
        {
            if (block.TryPickText(out TextBlock? text)) texts.Add(text.Text);
            else if (block.TryPickToolUse(out ToolUseBlock? use))
            {
                calls.Add(new ModelToolCall(use.ID, use.Name, JsonSerializer.Serialize(use.Input)));
            }
        }
        if (response.StopReason == "max_tokens" && calls.Count > 0)
        {
            throw new InvalidOperationException("The model's tool call was cut off at the output limit.");
        }
        return new ModelTurn(texts.Count == 0 ? null : string.Join("\n", texts), calls, false, echo);
    }
}
