using Application.Assistant;
using Xunit;

namespace WorkTrack.Tests.Assistant;

public class IntentMatcherTests
{
    [Theory]
    [InlineData("What's waiting for my approval?", "pending-approvals", null)]
    [InlineData("pending approvals", "pending-approvals", null)]
    [InlineData("Who's away today?", "away-today", null)]
    [InlineData("who is on leave", "away-today", null)]
    [InlineData("Who's away next week?", "away-next-week", null)]
    [InlineData("whose leave balance is low", "low-balances", null)]
    [InlineData("who is running out of leave", "low-balances", null)]
    [InlineData("who's late today", "attendance-issues", null)]
    [InlineData("who hasn't checked in", "attendance-issues", null)]
    [InlineData("missing timesheets", "timesheets-missing", null)]
    [InlineData("who hasn't submitted their timesheet", "timesheets-missing", null)]
    [InlineData("How many days does Maria have left?", "person-balance", "maria")]
    [InlineData("balance for Nikos Papadopoulos", "person-balance", "nikos papadopoulos")]
    [InlineData("María's balance", "person-balance", "maria")]
    [InlineData("What's Maria's leave balance?", "person-balance", "maria")]
    [InlineData("What is Maria's balance", "person-balance", "maria")]
    [InlineData("my balance", "person-balance", null)]
    [InlineData("Andreas balance", "person-balance", "andreas")]
    [InlineData("Andreas's balance", "person-balance", "andreas")]
    public void Message_goes_to_the_intent(string message, string id, string? argument)
    {
        var match = IntentMatcher.Match(message, HrIntentDefinitions.All);
        Assert.NotNull(match);
        Assert.Equal(id, match.IntentId);
        Assert.Equal(argument, match.Argument);
    }

    [Theory]
    [InlineData("???")]
    [InlineData("👋")]
    [InlineData("")]
    [InlineData("what's the weather")]
    public void Unrecognised_text_matches_nothing(string message) =>
        Assert.Null(IntentMatcher.Match(message, HrIntentDefinitions.All));

    [Fact]
    public void Normalise_lowercases_strips_diacritics_and_apostrophes()
    {
        Assert.Equal("whos away maria", IntentMatcher.Normalise("Who’s  AWAY, María?"));
    }
}
