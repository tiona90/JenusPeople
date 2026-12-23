using System.Text.Json;
using System.Text.Json.Nodes;
using Application.Attendance.Commands;
using Application.Reminders;
using Application.Teams;
using Domain;
using Domain.Interfaces;
using Infrastructure.Services.Teams;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Persistence;
using Xunit;

namespace WorkTrack.Tests.Teams;

/// <summary>
/// The Teams bot: who it answers, how it links a Teams user to an account, and that
/// what it records is exactly what the app's own check-in commands record.
/// </summary>
public class TeamsBotTests
{
    private const string Tenant = "tenant-1";
    private const string UserId = "u-eve";
    private const string Email = "eve@example.com";
    private const string AadId = "aad-eve";
    private const string TeamsId = "29:eve";
    private const string ServiceUrl = "https://smba.trafficmanager.net/emea/";

    private static AppDbContext SeedWorld(bool active = true, string? role = null)
    {
        var db = TestDb.Create();
        db.Departments.Add(new Department { Id = 1, Name = "Engineering", Code = "ENG" });
        db.Users.Add(new User { Id = UserId, UserName = "eve", DisplayName = "Eve Employee", Email = Email, IsActive = active });
        db.EmployeeProfiles.Add(new EmployeeProfile { Id = "p-eve", UserId = UserId, DepartmentId = 1 });
        if (role is not null)
        {
            db.Roles.Add(new Role { Id = "r", Name = role, NormalizedName = role.ToUpperInvariant() });
            db.UserRoles.Add(new UserRole { UserId = UserId, RoleId = "r" });
        }
        db.SaveChanges();
        db.ChangeTracker.Clear();
        return db;
    }

    private static (TeamsBot Bot, FakeTeamsConnector Connector) BotFor(AppDbContext db, FakeTeamsConnector? connector = null)
    {
        connector ??= new FakeTeamsConnector();
        connector.Members[TeamsId] = new TeamsMember(TeamsId, AadId, "EVE@example.com", "eve@corp.onmicrosoft.com", "Eve Employee");

        var services = new ServiceCollection();
        services.AddSingleton(db);
        services.AddSingleton<ILoggerFactory>(NullLoggerFactory.Instance);
        services.AddSingleton(typeof(ILogger<>), typeof(Logger<>));
        services.AddMediatR(cfg => cfg.RegisterServicesFromAssemblyContaining<CheckIn>());
        services.AddSingleton<ITeamsConnector>(connector);
        services.AddScoped<TeamsAccountLinker>();
        services.AddScoped<TeamsBot>();
        var sp = services.BuildServiceProvider();
        return (sp.GetRequiredService<TeamsBot>(), connector);
    }

    private static TeamsActivity Message(string text, string tenant = Tenant, string conversationType = "personal") => new()
    {
        Type = "message",
        Text = text,
        ChannelId = "msteams",
        ServiceUrl = ServiceUrl,
        From = new TeamsChannelAccount { Id = TeamsId, AadObjectId = AadId, Name = "Eve Employee" },
        Recipient = new TeamsChannelAccount { Id = "28:bot" },
        Conversation = new TeamsConversationAccount { Id = "a:conv-eve", ConversationType = conversationType, TenantId = tenant },
    };

    private static TeamsActivity Press(string verb)
    {
        var activity = Message("");
        activity.Type = "invoke";
        activity.Name = "adaptiveCard/action";
        activity.Value = JsonSerializer.SerializeToElement(new { action = new { type = "Action.Execute", verb } });
        return activity;
    }

    // Relaxed, so an apostrophe reads as one rather than \u0027.
    private static string AllText(JsonNode? node) =>
        node?.ToJsonString(new JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }) ?? "";

    private static List<AttendanceEvent> Events(AppDbContext db) =>
        db.AttendanceEvents.AsNoTracking().OrderBy(e => e.At).ToList();

    [Fact]
    public async Task Typing_check_in_links_the_account_by_directory_email_and_records_the_check_in()
    {
        using var db = SeedWorld();
        var (bot, connector) = BotFor(db);

        var response = await bot.HandleAsync(Message("Check in please"), CancellationToken.None);

        Assert.Null(response);
        var evt = Assert.Single(Events(db));
        Assert.Equal(AttendanceEventType.CheckIn, evt.Type);
        Assert.Equal("p-eve", evt.EmployeeProfileId);

        var link = Assert.Single(db.TeamsUserLinks.AsNoTracking().ToList());
        Assert.Equal(UserId, link.UserId);
        Assert.Equal(AadId, link.AadObjectId);
        Assert.Equal("a:conv-eve", link.ConversationId);
        Assert.Equal(ServiceUrl, link.ServiceUrl);

        var reply = Assert.Single(connector.Sent);
        Assert.Contains("Checked in at", AllText(reply.Message.Card));
        Assert.Contains(TeamsCommand.CheckOutVerb, AllText(reply.Message.Card));
    }

    [Fact]
    public async Task A_card_press_answers_with_the_replacement_card_and_records_the_action()
    {
        using var db = SeedWorld();
        var (bot, connector) = BotFor(db);
        await bot.HandleAsync(Press(TeamsCommand.CheckInVerb), CancellationToken.None);

        var response = await bot.HandleAsync(Press(TeamsCommand.StartBreakVerb), CancellationToken.None);

        Assert.NotNull(response);
        Assert.Equal(200, (int)response!["statusCode"]!);
        Assert.Equal("application/vnd.microsoft.card.adaptive", (string?)response["type"]);
        Assert.Contains("Break started at", AllText(response["value"]));
        Assert.Contains(TeamsCommand.EndBreakVerb, AllText(response["value"]));
        Assert.Equal([AttendanceEventType.CheckIn, AttendanceEventType.BreakStart], Events(db).Select(e => e.Type));
        Assert.Empty(connector.Sent); // an invoke is answered in the response, not with a new message
    }

    [Fact]
    public async Task What_the_app_refuses_the_bot_refuses_in_the_same_words()
    {
        using var db = SeedWorld();
        var (bot, _) = BotFor(db);
        await bot.HandleAsync(Press(TeamsCommand.CheckInVerb), CancellationToken.None);

        var response = await bot.HandleAsync(Press(TeamsCommand.CheckInVerb), CancellationToken.None);

        Assert.Contains("Already checked in.", AllText(response));
        Assert.Contains("Attention", AllText(response));
        Assert.Single(Events(db));
    }

    [Fact]
    public async Task Another_tenant_is_ignored_without_a_reply_or_a_link()
    {
        using var db = SeedWorld();
        var (bot, connector) = BotFor(db);

        await bot.HandleAsync(Message("check in", tenant: "someone-else"), CancellationToken.None);

        Assert.Empty(Events(db));
        Assert.Empty(connector.Sent);
        Assert.Empty(db.TeamsUserLinks.ToList());
    }

    [Fact]
    public async Task Nothing_happens_while_the_bot_is_not_configured()
    {
        using var db = SeedWorld();
        var (bot, connector) = BotFor(db, new FakeTeamsConnector { IsConfigured = false });

        await bot.HandleAsync(Message("check in"), CancellationToken.None);

        Assert.Empty(Events(db));
        Assert.Empty(connector.Sent);
    }

    [Fact]
    public async Task A_directory_email_with_no_account_is_told_so_and_not_linked()
    {
        using var db = SeedWorld();
        var (bot, connector) = BotFor(db);
        connector.Members[TeamsId] = new TeamsMember(TeamsId, AadId, "stranger@example.com", null, "Stranger");

        await bot.HandleAsync(Message("check in"), CancellationToken.None);

        Assert.Empty(Events(db));
        Assert.Empty(db.TeamsUserLinks.ToList());
        Assert.Contains("couldn't find a Jenus People account", AllText(Assert.Single(connector.Sent).Message.Card));
    }

    [Fact]
    public async Task A_deactivated_account_is_refused()
    {
        using var db = SeedWorld(active: false);
        var (bot, connector) = BotFor(db);

        await bot.HandleAsync(Message("check in"), CancellationToken.None);

        Assert.Empty(Events(db));
        Assert.Contains(TeamsAccountLinker.DeactivatedMessage, AllText(Assert.Single(connector.Sent).Message.Card));
    }

    [Theory]
    [InlineData(AppRoles.SystemAdministrator)]
    [InlineData(AppRoles.HrAdministrator)]
    public async Task An_administrator_is_told_attendance_is_not_recorded_for_them(string role)
    {
        using var db = SeedWorld(role: role);
        var (bot, connector) = BotFor(db);

        await bot.HandleAsync(Message("check in"), CancellationToken.None);

        Assert.Empty(Events(db));
        Assert.Contains("isn't recorded for administrators", AllText(Assert.Single(connector.Sent).Message.Card));
    }

    [Fact]
    public async Task Outside_a_personal_chat_the_bot_only_points_to_one()
    {
        using var db = SeedWorld();
        var (bot, connector) = BotFor(db);

        await bot.HandleAsync(Message("check in", conversationType: "groupChat"), CancellationToken.None);

        Assert.Empty(Events(db));
        Assert.Equal(TeamsBot.PersonalChatOnlyMessage, Assert.Single(connector.Sent).Message.Text);
    }

    [Fact]
    public async Task Text_it_does_not_recognise_gets_help_and_records_nothing()
    {
        using var db = SeedWorld();
        var (bot, connector) = BotFor(db);

        await bot.HandleAsync(Message("hello there"), CancellationToken.None);

        Assert.Empty(Events(db));
        Assert.Contains("Type **check in**", AllText(Assert.Single(connector.Sent).Message.Card));
    }

    [Theory]
    [InlineData("check in", TeamsCommandKind.CheckIn)]
    [InlineData("Check-in!", TeamsCommandKind.CheckIn)]
    [InlineData("<at>Jenus People</at> checkin", TeamsCommandKind.CheckIn)]
    [InlineData("in", TeamsCommandKind.CheckIn)]
    [InlineData("check out", TeamsCommandKind.CheckOut)]
    [InlineData("checkout", TeamsCommandKind.CheckOut)]
    [InlineData("break", TeamsCommandKind.StartBreak)]
    [InlineData("going for lunch", TeamsCommandKind.StartBreak)]
    [InlineData("back", TeamsCommandKind.EndBreak)]
    [InlineData("back from lunch", TeamsCommandKind.EndBreak)]
    [InlineData("I'm back", TeamsCommandKind.EndBreak)]
    [InlineData("end break", TeamsCommandKind.EndBreak)]
    [InlineData("status", TeamsCommandKind.Status)]
    [InlineData("hello", TeamsCommandKind.Help)]
    [InlineData("", TeamsCommandKind.Help)]
    public void Typed_commands_are_read_conservatively(string text, TeamsCommandKind expected) =>
        Assert.Equal(expected, TeamsCommand.FromText(text));

    [Theory]
    [InlineData("out", new[] { TeamsCommand.CheckInVerb })]
    [InlineData("in", new[] { TeamsCommand.StartBreakVerb, TeamsCommand.CheckOutVerb })]
    [InlineData("break", new[] { TeamsCommand.EndBreakVerb })]
    [InlineData("done", new[] { TeamsCommand.CheckInVerb })]
    public void The_card_offers_the_moves_the_day_allows(string status, string[] verbs) =>
        Assert.Equal(verbs, TeamsAttendanceCard.ButtonsFor(status).Select(b => b.Verb));

    [Theory]
    [InlineData("https://smba.trafficmanager.net/emea/", true)]
    [InlineData("https://europe.webchat.botframework.com/", true)]
    [InlineData("http://smba.trafficmanager.net/emea/", false)]
    [InlineData("https://smbaevil.trafficmanager.net/", false)]
    [InlineData("https://evil.example.com/smba.trafficmanager.net", false)]
    [InlineData("https://botframework.com.evil.example/", false)]
    public void The_bot_token_is_only_ever_sent_to_Microsoft(string url, bool trusted) =>
        Assert.Equal(trusted, TeamsConnectorClient.IsTrustedServiceUrl(url));

    /* ── reminders ──────────────────────────────────────────────────────── */

    private static readonly AppSettings AlwaysWorking = new()
    {
        EmailNotificationsEnabled = true,
        WorkingDays = "custom",
        WorkingDaysCustom = "sun,mon,tue,wed,thu,fri,sat",
        HolidayCountryCode = null,
    };

    private static async Task<(FakeEmailService Email, FakeTeamsConnector Teams)> RunCheckInReminderAsync(AppDbContext db, bool linkEve)
    {
        db.Users.Add(new User { Id = "u-tom", UserName = "tom", DisplayName = "Tom", Email = "tom@example.com" });
        db.EmployeeProfiles.Add(new EmployeeProfile { Id = "p-tom", UserId = "u-tom", DepartmentId = 1 });
        if (linkEve)
        {
            db.TeamsUserLinks.Add(new TeamsUserLink
            {
                UserId = UserId, AadObjectId = AadId, TeamsUserId = TeamsId, TenantId = Tenant,
                ConversationId = "a:conv-eve", ServiceUrl = ServiceUrl,
            });
        }
        db.SaveChanges();

        var email = new FakeEmailService();
        var teams = new FakeTeamsConnector();
        var cards = new TeamsReminderCards(db, teams, NullLogger<TeamsReminderCards>.Instance);
        await new ReminderDispatcher(db, email, NullLogger<ReminderDispatcher>.Instance, teams: cards)
            .DispatchAsync(ReminderDispatcher.CheckInReminder, AlwaysWorking, CancellationToken.None);
        return (email, teams);
    }

    [Fact]
    public async Task A_linked_user_gets_the_check_in_card_on_Teams_instead_of_the_email()
    {
        using var db = SeedWorld();

        var (email, teams) = await RunCheckInReminderAsync(db, linkEve: true);

        var card = Assert.Single(teams.Sent);
        Assert.Equal("a:conv-eve", card.ConversationId);
        Assert.Contains(TeamsReminderCards.CheckInNotice, AllText(card.Message.Card));
        Assert.Contains(TeamsCommand.CheckInVerb, AllText(card.Message.Card));
        Assert.Equal(["tom@example.com"], email.Sent.Select(s => s.Recipient));
    }

    [Fact]
    public async Task A_card_Teams_refuses_falls_back_to_the_email()
    {
        using var db = SeedWorld();
        db.Users.Add(new User { Id = "u-tom", UserName = "tom", DisplayName = "Tom", Email = "tom@example.com" });
        db.EmployeeProfiles.Add(new EmployeeProfile { Id = "p-tom", UserId = "u-tom", DepartmentId = 1 });
        db.TeamsUserLinks.Add(new TeamsUserLink
        {
            UserId = UserId, AadObjectId = AadId, TeamsUserId = TeamsId, TenantId = Tenant,
            ConversationId = "a:conv-eve", ServiceUrl = ServiceUrl,
        });
        db.SaveChanges();

        var email = new FakeEmailService();
        var teams = new FakeTeamsConnector { SendResult = false };
        var cards = new TeamsReminderCards(db, teams, NullLogger<TeamsReminderCards>.Instance);
        await new ReminderDispatcher(db, email, NullLogger<ReminderDispatcher>.Instance, teams: cards)
            .DispatchAsync(ReminderDispatcher.CheckInReminder, AlwaysWorking, CancellationToken.None);

        Assert.Equal(["eve@example.com", "tom@example.com"], email.Sent.Select(s => s.Recipient).Order());
    }

    [Fact]
    public async Task Without_a_link_everyone_is_emailed_as_before()
    {
        using var db = SeedWorld();

        var (email, teams) = await RunCheckInReminderAsync(db, linkEve: false);

        Assert.Empty(teams.Sent);
        Assert.Equal(["eve@example.com", "tom@example.com"], email.Sent.Select(s => s.Recipient).Order());
    }
}

internal sealed class FakeTeamsConnector : ITeamsConnector
{
    public bool IsConfigured { get; set; } = true;
    public string? TenantId { get; set; } = "tenant-1";
    public bool SendResult { get; set; } = true;
    public Dictionary<string, TeamsMember> Members { get; } = [];
    public List<(string ServiceUrl, string ConversationId, TeamsOutgoingMessage Message)> Sent { get; } = [];

    public Task<TeamsMember?> GetMemberAsync(string serviceUrl, string conversationId, string memberId, CancellationToken ct) =>
        Task.FromResult(Members.TryGetValue(memberId, out var m) ? m : null);

    public Task<bool> SendAsync(string serviceUrl, string conversationId, TeamsOutgoingMessage message, CancellationToken ct)
    {
        if (SendResult) Sent.Add((serviceUrl, conversationId, message));
        return Task.FromResult(SendResult);
    }
}
