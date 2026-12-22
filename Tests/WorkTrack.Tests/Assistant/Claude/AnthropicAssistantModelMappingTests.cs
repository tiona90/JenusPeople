using System.Text.Json;
using Anthropic.Models.Messages;
using Domain.Interfaces;
using Infrastructure.Services.Assistant;
using Microsoft.Extensions.Options;
using Xunit;

namespace WorkTrack.Tests.Assistant.Claude;

public class AnthropicAssistantModelMappingTests
{
    private static readonly AnthropicAssistantOptions Options = new()
    {
        Model = "claude-sonnet-5-5",
        MaxOutputTokens = 777,
        Effort = "low",
    };

    private static MessageCreateParams Map(params ModelMessage[] messages) =>
        AnthropicRequestMapper.ToParams(
            new ModelRequest("be helpful", messages,
            [
                new ModelTool("who_is_away", "Who is away.",
                    """{"type":"object","properties":{"person":{"type":"string","description":"Name"}},"required":["person"]}"""),
            ]),
            Options);

    private static string Role(MessageParam m) =>
        JsonDocument.Parse(JsonSerializer.Serialize(m)).RootElement.GetProperty("role").GetString()!;

    private static Message Reply(string json) => JsonSerializer.Deserialize<Message>(json)!;

    private static string Wrap(string stopReason, string content) =>
        "{\"id\":\"msg_1\",\"type\":\"message\",\"role\":\"assistant\",\"model\":\"claude-sonnet-5-5\",\"stop_reason\":\"" + stopReason
        + "\",\"stop_sequence\":null,\"content\":" + content
        + ",\"usage\":{\"input_tokens\":1,\"output_tokens\":1}}";

    [Fact]
    public void The_request_carries_model_tokens_effort_and_system()
    {
        var p = Map(new ModelTextMessage("user", "hi"));
        Assert.Equal("claude-sonnet-5-5", p.Model.Raw());
        Assert.Equal(777, p.MaxTokens);
        Assert.Equal(Effort.Low, p.OutputConfig!.Effort!.Value());
        Assert.Contains("be helpful", JsonSerializer.Serialize(p.System));
    }

    [Fact]
    public void Effort_follows_the_option_and_defaults_to_low()
    {
        Assert.Equal(Effort.High, AnthropicRequestMapper.ParseEffort("High"));
        Assert.Equal(Effort.Low, AnthropicRequestMapper.ParseEffort("nonsense"));
        Assert.Equal(Effort.Low, AnthropicRequestMapper.ParseEffort(null));
    }

    [Fact]
    public void It_never_sends_thinking_or_a_tool_choice_and_the_sdk_has_no_sampling_properties_to_set()
    {
        var p = Map(new ModelTextMessage("user", "hi"));
        Assert.Null(p.Thinking);
        Assert.Null(p.ToolChoice);
    }

    [Fact]
    public void A_tool_carries_its_name_description_and_schema()
    {
        var tool = Assert.Single(Map(new ModelTextMessage("user", "hi")).Tools!);
        Assert.True(tool.TryPickTool(out var t));
        Assert.Equal("who_is_away", t!.Name);
        Assert.Equal("Who is away.", t.Description);
        Assert.Contains("person", t.InputSchema.Properties!.Keys);
        Assert.Equal(["person"], t.InputSchema.Required!);
    }

    [Fact]
    public void History_text_becomes_user_and_assistant_messages()
    {
        var p = Map(new ModelTextMessage("user", "q"), new ModelTextMessage("assistant", "a"));
        Assert.Equal("user", Role(p.Messages[0]));
        Assert.Equal("assistant", Role(p.Messages[1]));
    }

    [Fact]
    public void A_tool_result_batch_is_one_user_message_with_a_result_per_call()
    {
        var p = Map(new ModelToolResultsMessage(
        [
            new ModelToolResult("toolu_1", "one", false),
            new ModelToolResult("toolu_2", "two", true),
        ]));
        var message = Assert.Single(p.Messages);
        Assert.Equal("user", Role(message));
        var json = JsonSerializer.Serialize(message);
        Assert.Contains("toolu_1", json);
        Assert.Contains("toolu_2", json);
        Assert.Equal(2, JsonDocument.Parse(json).RootElement.GetProperty("content").GetArrayLength());
    }

    [Fact]
    public void Text_blocks_are_joined_and_tool_use_blocks_become_calls()
    {
        var turn = AnthropicRequestMapper.ToTurn(Reply(Wrap("tool_use", """
            [{"type":"text","text":"One."},
             {"type":"text","text":"Two."},
             {"type":"tool_use","id":"toolu_9","name":"who_is_away","input":{"person":"Ann"}}]
            """)));
        Assert.Equal("One.\nTwo.", turn.Text);
        Assert.False(turn.Refused);
        var call = Assert.Single(turn.ToolCalls);
        Assert.Equal("toolu_9", call.Id);
        Assert.Equal("who_is_away", call.Name);
        Assert.Equal("Ann", JsonDocument.Parse(call.ArgumentsJson).RootElement.GetProperty("person").GetString());
    }

    [Fact]
    public void A_refusal_is_reported_as_refused()
    {
        var turn = AnthropicRequestMapper.ToTurn(Reply(Wrap("refusal", "[]")));
        Assert.True(turn.Refused);
        Assert.Null(turn.Text);
    }

    [Fact]
    public void The_echo_round_trips_thinking_and_tool_use_unchanged()
    {
        var turn = AnthropicRequestMapper.ToTurn(Reply(Wrap("tool_use", """
            [{"type":"thinking","thinking":"hmm","signature":"sig123"},
             {"type":"tool_use","id":"toolu_9","name":"who_is_away","input":{}}]
            """)));
        var p = Map(new ModelEchoMessage(turn.Echo), new ModelToolResultsMessage([new ModelToolResult("toolu_9", "ok", false)]));
        var assistant = JsonSerializer.Serialize(p.Messages[0]);
        Assert.Equal("assistant", Role(p.Messages[0]));
        Assert.Contains("sig123", assistant);
        Assert.Contains("\"thinking\":\"hmm\"", assistant);
        Assert.Contains("toolu_9", assistant);
    }

    [Fact]
    public void Without_a_key_the_model_is_not_configured()
    {
        Assert.False(new AnthropicAssistantModel(Microsoft.Extensions.Options.Options.Create(new AnthropicAssistantOptions())).IsConfigured);
        Assert.True(new AnthropicAssistantModel(Microsoft.Extensions.Options.Options.Create(new AnthropicAssistantOptions { ApiKey = "x" })).IsConfigured);
    }
}
