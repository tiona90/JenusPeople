using Application.Assistant;
using Application.Assistant.Claude;
using Infrastructure.Services.Assistant;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace WorkTrack.Tests.Assistant.Claude;

public class AssistantWiringTests
{
    [Fact]
    public void Every_registered_tool_has_a_unique_name_and_there_are_fourteen()
    {
        using var db = TestDb.Create();
        var sp = AssistantTestHost.Create(db);

        var names = sp.GetServices<IAssistantTool>().Select(t => t.Definition.Name).ToList();

        // A duplicate would throw when ClaudeAssistant is built, turning every ask
        // (keyword mode included) into a 500.
        Assert.Equal(names.Count, names.Distinct(StringComparer.Ordinal).Count());
        Assert.Equal(14, names.Count);
        foreach (var n in new[] { "project_hours", "list_projects", "person_leave_history", "person_timesheets", "upcoming_birthdays_anniversaries", "headcount_by_department", "leave_taken_by_type" })
            Assert.Single(names, n);
    }

    [Fact]
    public void The_two_options_classes_agree_on_every_default_they_share()
    {
        var infra = new AnthropicAssistantOptions();
        var app = new AssistantClaudeOptions();

        Assert.Equal(app.Model, infra.Model);
        Assert.Equal(app.Effort, infra.Effort);
        Assert.Equal(app.MaxOutputTokens, infra.MaxOutputTokens);
        Assert.Equal(app.TimeoutSeconds, infra.TimeoutSeconds);
        Assert.Equal(app.ApiKey, infra.ApiKey);
        Assert.Equal(AssistantClaudeOptions.SectionName, AnthropicAssistantOptions.SectionName);
    }
}
