using System.Text.Json;
using Anthropic;
using Anthropic.Exceptions;
using Anthropic.Models.Messages;
using Domain.Interfaces;
using Microsoft.Extensions.Logging;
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
    private readonly ILogger<AnthropicAssistantModel> _logger;
    private readonly Lazy<AnthropicClient> _client;

    public AnthropicAssistantModel(IOptions<AnthropicAssistantOptions> options, ILogger<AnthropicAssistantModel> logger)
    {
        _options = options.Value;
        _logger = logger;
        _client = new Lazy<AnthropicClient>(() => new AnthropicClient
        {
            ApiKey = CleanKey(_options.ApiKey),
            // Never shorter than the loop's own cap, with headroom for the one retry.
            Timeout = TimeSpan.FromSeconds(Math.Max(_options.TimeoutSeconds, 45) + 15),
            MaxRetries = 0,
        });
    }

    // Status, error type and request id only: never the message (it can echo the request) or the key.
    private void LogApiFailure(Exception ex)
    {
        if (ex is not AnthropicApiException api) return;
        _logger.LogWarning("The Anthropic API refused a call: HTTP {StatusCode}, error type {ErrorType}, request id {RequestId}.",
            (int)api.StatusCode, (api as AnthropicServiceException)?.Type?.Raw(), api.RequestID);
    }

    public bool IsConfigured => CleanKey(_options.ApiKey) is not null;

    /// <summary>The key as the SDK should see it: trimmed (a pasted secret often carries a newline), or null when blank.</summary>
    public static string? CleanKey(string? key) => string.IsNullOrWhiteSpace(key) ? null : key.Trim();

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
            LogApiFailure(ex);
            await Task.Delay(TimeSpan.FromSeconds(1), ct);
            try
            {
                response = await _client.Value.Messages.Create(parameters, ct);
            }
            catch (Exception retry)
            {
                LogApiFailure(retry);
                throw;
            }
        }
        catch (Exception ex)
        {
            LogApiFailure(ex);
            throw;
        }
        AnthropicRequestMapper.LogCall(_logger, response);
        return AnthropicRequestMapper.ToTurn(response, _logger);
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

    public const string TruncatedMarker = " … (the answer was cut short — ask for fewer details or a narrower question)";

    /// <summary>One Information line per call: model, stop reason and token counts. Never content.</summary>
    public static void LogCall(ILogger logger, Message response) =>
        logger.LogInformation("Assistant model call: model {Model}, stop reason {StopReason}, input tokens {InputTokens}, output tokens {OutputTokens}.",
            response.Model.Raw(), response.StopReason, response.Usage.InputTokens, response.Usage.OutputTokens);

    public static ModelTurn ToTurn(Message response, ILogger? logger = null)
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
        var joined = texts.Count == 0 ? null : string.Join("\n", texts);
        if (response.StopReason == "max_tokens" && joined is not null)
        {
            // A cut-off answer must not read as a finished one.
            logger?.LogWarning("The assistant model's answer was cut off: stop reason {StopReason}, output tokens {OutputTokens}.",
                response.StopReason, response.Usage.OutputTokens);
            joined += TruncatedMarker;
        }
        return new ModelTurn(joined, calls, false, echo);
    }
}
