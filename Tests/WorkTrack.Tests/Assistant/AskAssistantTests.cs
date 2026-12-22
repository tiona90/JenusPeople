using Application.Assistant;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Xunit;

namespace WorkTrack.Tests.Assistant;

public class AskAssistantTests
{
    private sealed class FakeIntent(IntentDefinition definition) : IAssistantIntent
    {
        public IntentDefinition Definition { get; } = definition;
        public Task<AssistantAnswer> RunAsync(AssistantCaller caller, string? argument, CancellationToken ct) =>
            Task.FromResult(new AssistantAnswer(Definition.Id, "fake", [], []));
    }

    private static readonly IntentDefinition First = new("first", "d", "First chip?", ["alpha"], false);
    private static readonly IntentDefinition Second = new("second", "d", "Second chip?", ["beta"], false);

    private static IServiceProvider Host(Persistence.AppDbContext db) =>
        AssistantTestHost.Create(db, s =>
        {
            s.RemoveAll<IAssistantIntent>();
            s.AddScoped<IAssistantIntent>(_ => new FakeIntent(First));
            s.AddScoped<IAssistantIntent>(_ => new FakeIntent(Second));
        });

    [Fact]
    public async Task Unrecognised_text_answers_unknown_with_every_suggestion()
    {
        using var db = TestDb.Create();
        var answer = await AssistantTestHost.AskAsync(Host(db), "u1", "what's the weather", DateTime.UtcNow);

        Assert.Equal("unknown", answer.Intent);
        Assert.Equal("I can't answer that yet. I can tell you:", answer.Text);
        Assert.Empty(answer.Items);
        Assert.Equal(["First chip?", "Second chip?"], answer.Suggestions);
    }

    [Fact]
    public async Task A_matching_message_runs_its_intent_and_carries_the_chips()
    {
        using var db = TestDb.Create();
        var answer = await AssistantTestHost.AskAsync(Host(db), "u1", "alpha please", DateTime.UtcNow);

        Assert.Equal("first", answer.Intent);
        Assert.Equal(["First chip?", "Second chip?"], answer.Suggestions);
    }

    [Theory]
    [InlineData("", false)]
    [InlineData("   ", false)]
    [InlineData("hi", true)]
    public void Blank_message_is_refused_by_the_validator(string message, bool valid)
    {
        var result = new AskAssistant.Validator().Validate(new AskAssistant.Query { Role = AssistantRole.Hr, Message = message, RequestingUserId = "u" });
        Assert.Equal(valid, result.IsValid);
    }

    [Fact]
    public void Message_length_is_capped_at_500()
    {
        var validator = new AskAssistant.Validator();
        Assert.False(validator.Validate(new AskAssistant.Query { Role = AssistantRole.Hr, Message = new string('a', 501) }).IsValid);
        Assert.True(validator.Validate(new AskAssistant.Query { Role = AssistantRole.Hr, Message = new string('a', 500) }).IsValid);
    }

    [Fact]
    public async Task Suggestions_are_listed_in_registration_order()
    {
        using var db = TestDb.Create();
        var result = await Host(db).GetRequiredService<MediatR.IMediator>().Send(new GetAssistantSuggestions.Query { Role = AssistantRole.Hr });

        Assert.True(result.IsSuccess);
        Assert.Equal(["First chip?", "Second chip?"], result.Value);
    }
}
