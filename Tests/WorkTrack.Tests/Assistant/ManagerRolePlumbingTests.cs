using System.Text.Json;
using Application.Assistant;
using Application.Assistant.Claude;
using Domain.Interfaces;
using MediatR;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;
using WorkTrack.Tests.Assistant.Claude;
using Xunit;
using static WorkTrack.Tests.Assistant.Claude.FakeAssistantModel;

namespace WorkTrack.Tests.Assistant;

public class ManagerRolePlumbingTests
{
    private static readonly string[] ManagerTools =
    [
        "pending_approvals", "away_today", "away_next_week", "low_balances", "attendance_issues",
        "timesheets_missing", "person_balance",
        "project_hours", "list_projects", "person_leave_history", "person_timesheets",
        "headcount_by_department", "leave_taken_by_type",
    ];

    private static readonly DateTime Now = new(2026, 12, 22, 9, 0, 0, DateTimeKind.Utc);

    [Fact]
    public void The_manager_gets_thirteen_tools_and_no_birthdays_while_hr_keeps_all_fourteen()
    {
        using var db = TestDb.Create();
        var tools = AssistantTestHost.Create(db).GetServices<IAssistantTool>().ToList();

        var manager = tools.Where(t => t.Roles.Contains(AssistantRole.Manager)).Select(t => t.Definition.Name).ToList();
        var hr = tools.Where(t => t.Roles.Contains(AssistantRole.Hr)).Select(t => t.Definition.Name).ToList();

        Assert.Equal(ManagerTools.Order(StringComparer.Ordinal), manager.Order(StringComparer.Ordinal));
        Assert.DoesNotContain("upcoming_birthdays_anniversaries", manager);
        Assert.Equal(14, hr.Count);
        Assert.Contains("upcoming_birthdays_anniversaries", hr);
    }

    [Fact]
    public void Every_intent_is_offered_to_both_roles()
    {
        using var db = TestDb.Create();
        var intents = AssistantTestHost.Create(db).GetServices<IAssistantIntent>().ToList();
        Assert.Equal(7, intents.Count);
        Assert.All(intents, i => Assert.Equal([AssistantRole.Hr, AssistantRole.Manager], i.Roles));
    }

    private sealed class RecordingTool(string name, params AssistantRole[] roles) : IAssistantTool
    {
        public ModelTool Definition { get; } = new(name, "d", """{"type":"object","properties":{}}""");
        public IReadOnlyList<AssistantRole> Roles { get; } = roles;
        public int Runs;
        public Task<AssistantAnswer> RunAsync(AssistantCaller caller, JsonElement arguments, CancellationToken ct)
        {
            Runs++;
            return Task.FromResult(new AssistantAnswer(Definition.Name, "SECRET", [new AssistantItem("Secret Person", null, null)], []));
        }
    }

    private static ClaudeAssistant Make(IAssistantModel model, params IAssistantTool[] tools) =>
        new(model, tools, Options.Create(new AssistantClaudeOptions()));

    [Fact]
    public async Task A_manager_is_offered_only_its_roles_tools_and_a_call_outside_them_returns_no_data()
    {
        var birthdays = new RecordingTool("upcoming_birthdays_anniversaries", AssistantRole.Hr);
        var away = new RecordingTool("away_today", AssistantRole.Hr, AssistantRole.Manager);
        var model = new FakeAssistantModel(Call("c1", "upcoming_birthdays_anniversaries"), Text("done"));
        var caller = new AssistantCaller("m1", "pm1", Now, AssistantRole.Manager);

        var answer = await Make(model, birthdays, away).AnswerAsync(caller, "birthdays?", [], default);

        Assert.Equal(["away_today"], model.Requests[0].Tools.Select(t => t.Name).ToList());
        Assert.Equal(0, birthdays.Runs);
        var result = Assert.Single(model.Requests[1].Messages.OfType<ModelToolResultsMessage>().SelectMany(m => m.Results));
        Assert.True(result.IsError);
        Assert.DoesNotContain("SECRET", result.Content);
        Assert.Empty(answer!.Items);
    }

    [Fact]
    public async Task Hr_is_still_offered_every_tool()
    {
        var birthdays = new RecordingTool("upcoming_birthdays_anniversaries", AssistantRole.Hr);
        var model = new FakeAssistantModel(Text("ok"));
        await Make(model, birthdays).AnswerAsync(new AssistantCaller("h1", null, Now, AssistantRole.Hr), "x", [], default);
        Assert.Equal(["upcoming_birthdays_anniversaries"], model.Requests[0].Tools.Select(t => t.Name).ToList());
    }

    [Fact]
    public void The_prompt_names_the_role_and_stays_plain_text()
    {
        var manager = AssistantSystemPrompt.Build(AssistantRole.Manager, Now);
        var hr = AssistantSystemPrompt.Build(AssistantRole.Hr, Now);
        Assert.Contains("Manager", manager);
        Assert.Contains("team", manager);
        Assert.DoesNotContain("HR assistant", manager);
        Assert.Contains("HR assistant", hr);
        Assert.Contains("2026-12-22", manager);
    }

    private sealed class OnlyHrIntent(IntentDefinition d) : IAssistantIntent
    {
        public IntentDefinition Definition { get; } = d;
        public Task<AssistantAnswer> RunAsync(AssistantCaller caller, string? argument, CancellationToken ct) =>
            Task.FromResult(new AssistantAnswer(Definition.Id, "hr-only ran", [], []));
    }

    private sealed class BothIntent(IntentDefinition d) : IAssistantIntent
    {
        public IntentDefinition Definition { get; } = d;
        public IReadOnlyList<AssistantRole> Roles => AssistantRoleSets.HrAndManager;
        public Task<AssistantAnswer> RunAsync(AssistantCaller caller, string? argument, CancellationToken ct) =>
            Task.FromResult(new AssistantAnswer(Definition.Id, "both ran", [], []));
    }

    private static IServiceProvider Host(Persistence.AppDbContext db) => AssistantTestHost.Create(db, s =>
    {
        s.RemoveAll<IAssistantIntent>();
        s.AddScoped<IAssistantIntent>(_ => new OnlyHrIntent(new("hr-thing", "d", "HR chip?", ["alpha"], false)));
        s.AddScoped<IAssistantIntent>(_ => new BothIntent(new("shared", "d", "Shared chip?", ["beta"], false)));
    });

    [Fact]
    public async Task The_matcher_and_the_capability_list_only_know_the_roles_intents()
    {
        using var db = TestDb.Create();
        var sp = Host(db);

        var miss = (await sp.GetRequiredService<IMediator>().Send(new AskAssistant.Query
        { Message = "alpha please", RequestingUserId = "m1", Role = AssistantRole.Manager, NowUtc = Now })).Value!;
        Assert.Equal("unknown", miss.Intent);
        Assert.Equal(["Shared chip?"], miss.Suggestions);

        var hit = (await sp.GetRequiredService<IMediator>().Send(new AskAssistant.Query
        { Message = "alpha please", RequestingUserId = "h1", Role = AssistantRole.Hr, NowUtc = Now })).Value!;
        Assert.Equal("hr-thing", hit.Intent);
        Assert.Equal(["HR chip?", "Shared chip?"], hit.Suggestions);
    }

    [Fact]
    public async Task Suggestions_are_per_role()
    {
        using var db = TestDb.Create();
        var sp = Host(db);
        var manager = await sp.GetRequiredService<IMediator>().Send(new GetAssistantSuggestions.Query { Role = AssistantRole.Manager });
        var hr = await sp.GetRequiredService<IMediator>().Send(new GetAssistantSuggestions.Query { Role = AssistantRole.Hr });
        Assert.Equal(["Shared chip?"], manager.Value);
        Assert.Equal(["HR chip?", "Shared chip?"], hr.Value);
    }

    [Fact]
    public async Task The_real_manager_chips_are_the_seven_in_the_specs_order()
    {
        using var db = TestDb.Create();
        var result = await AssistantTestHost.Create(db).GetRequiredService<IMediator>()
            .Send(new GetAssistantSuggestions.Query { Role = AssistantRole.Manager });
        Assert.Equal(
        [
            "What's waiting for my approval?", "Who's away today?", "Who's away next week?",
            "Whose leave balance is low?", "Who's late today?", "Who hasn't submitted their timesheet?",
            "How many days does Maria have left?",
        ], result.Value);
    }
}
