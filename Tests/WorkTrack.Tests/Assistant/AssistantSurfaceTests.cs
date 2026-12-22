using System.Reflection;
using API.Controllers;
using Application.Assistant;
using Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace WorkTrack.Tests.Assistant;

public class AssistantSurfaceTests
{
    [Fact]
    public void The_controller_admits_the_hr_administrator_and_the_manager_only()
    {
        var gate = typeof(AssistantController).GetCustomAttribute<AuthorizeAttribute>();
        Assert.NotNull(gate);
        Assert.Equal(AppRoles.AssistantRoles, gate!.Roles);
        Assert.Equal([AppRoles.HrAdministrator, AppRoles.Manager], gate.Roles!.Split(','));
    }

    [Fact]
    public void Ask_is_a_post_and_suggestions_a_get()
    {
        var ask = typeof(AssistantController).GetMethod(nameof(AssistantController.Ask))!;
        var suggestions = typeof(AssistantController).GetMethod(nameof(AssistantController.Suggestions))!;
        Assert.Equal("ask", ask.GetCustomAttribute<HttpPostAttribute>()!.Template);
        Assert.Equal("suggestions", suggestions.GetCustomAttribute<HttpGetAttribute>()!.Template);
    }

    [Fact]
    public void Every_hr_intent_is_registered()
    {
        var services = new ServiceCollection().AddAssistantIntents();
        Assert.Equal(7, services.Count(d => d.ServiceType == typeof(IAssistantIntent)));
    }
}

internal sealed class HeaderAuthHandler(
    Microsoft.Extensions.Options.IOptionsMonitor<Microsoft.AspNetCore.Authentication.AuthenticationSchemeOptions> options,
    Microsoft.Extensions.Logging.ILoggerFactory logger,
    System.Text.Encodings.Web.UrlEncoder encoder)
    : Microsoft.AspNetCore.Authentication.AuthenticationHandler<Microsoft.AspNetCore.Authentication.AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string Scheme = "HeaderTest";

    protected override Task<Microsoft.AspNetCore.Authentication.AuthenticateResult> HandleAuthenticateAsync()
    {
        if (!Request.Headers.TryGetValue("X-Test-User", out var user))
            return Task.FromResult(Microsoft.AspNetCore.Authentication.AuthenticateResult.NoResult());
        // Several roles may be given, comma-separated, to drive a user who holds more than one.
        var roles = Request.Headers["X-Test-Role"].ToString().Split(',', StringSplitOptions.RemoveEmptyEntries);
        var identity = new System.Security.Claims.ClaimsIdentity(
            roles.Select(r => new System.Security.Claims.Claim(System.Security.Claims.ClaimTypes.Role, r))
                .Append(new System.Security.Claims.Claim(System.Security.Claims.ClaimTypes.NameIdentifier, user.ToString())),
            Scheme);
        var ticket = new Microsoft.AspNetCore.Authentication.AuthenticationTicket(
            new System.Security.Claims.ClaimsPrincipal(identity), Scheme);
        return Task.FromResult(Microsoft.AspNetCore.Authentication.AuthenticateResult.Success(ticket));
    }
}

/// <summary>The real host, with a header-driven sign-in so role gates and the per-user limit can be driven end to end.</summary>
public class AssistantHostTests : IAsyncLifetime
{
    private ProductionHostFactoryWithAuth? _factory;
    private HttpClient _client = null!;

    public Task InitializeAsync()
    {
        _factory = new ProductionHostFactoryWithAuth();
        _client = _factory.CreateClient();
        return Task.CompletedTask;
    }

    public Task DisposeAsync()
    {
        _client.Dispose();
        _factory!.Dispose();
        return Task.CompletedTask;
    }

    private HttpRequestMessage Req(HttpMethod method, string url, string? user, string? role, string? json = null)
    {
        var r = new HttpRequestMessage(method, url);
        if (user is not null) r.Headers.Add("X-Test-User", user);
        if (role is not null) r.Headers.Add("X-Test-Role", role);
        if (json is not null) r.Content = new StringContent(json, System.Text.Encoding.UTF8, "application/json");
        return r;
    }

    [Fact]
    public async Task Status_and_ask_are_anonymous_401_and_other_roles_403()
    {
        foreach (var (method, url, body) in new[]
        {
            (HttpMethod.Get, "/api/assistant/status", (string?)null),
            (HttpMethod.Post, "/api/assistant/ask", "{\"message\":\"hi\"}"),
        })
        {
            Assert.Equal(System.Net.HttpStatusCode.Unauthorized, (await _client.SendAsync(Req(method, url, null, null, body))).StatusCode);
            foreach (var role in new[] { AppRoles.SystemAdministrator, AppRoles.Employee })
            {
                Assert.Equal(System.Net.HttpStatusCode.Forbidden, (await _client.SendAsync(Req(method, url, "u1", role, body))).StatusCode);
            }
        }
    }

    [Fact]
    public async Task A_manager_may_use_status_suggestions_and_ask()
    {
        foreach (var (method, url, body) in new[]
        {
            (HttpMethod.Get, "/api/assistant/status", (string?)null),
            (HttpMethod.Get, "/api/assistant/suggestions", (string?)null),
            (HttpMethod.Post, "/api/assistant/ask", "{\"message\":\"hi\"}"),
        })
        {
            var response = await _client.SendAsync(Req(method, url, "m1", AppRoles.Manager, body));
            Assert.Equal(System.Net.HttpStatusCode.OK, response.StatusCode);
        }
    }

    [Fact]
    public async Task Suggestions_refuse_employee_and_system_administrator_and_anonymous()
    {
        foreach (var role in new[] { AppRoles.SystemAdministrator, AppRoles.Employee })
            Assert.Equal(System.Net.HttpStatusCode.Forbidden,
                (await _client.SendAsync(Req(HttpMethod.Get, "/api/assistant/suggestions", "u1", role))).StatusCode);
        Assert.Equal(System.Net.HttpStatusCode.Unauthorized,
            (await _client.SendAsync(Req(HttpMethod.Get, "/api/assistant/suggestions", null, null))).StatusCode);
    }

    private async Task SeedRoleWorldAsync()
    {
        using var scope = _factory!.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<Persistence.AppDbContext>();
        db.Departments.Add(new Domain.Department { Id = 1, Name = "Engineering", Code = "ENG" });
        db.LeaveTypes.AddRange(
            new Domain.LeaveType { Id = 1, Name = "Annual Leave", IsActive = true, RequiresManagerApproval = true },
            new Domain.LeaveType { Id = 2, Name = "Sabbatical", IsActive = true, RequiresHrApproval = true });
        db.Users.AddRange(
            new Domain.User { Id = "m1", UserName = "m1", DisplayName = "Mia Manager", IsActive = true },
            new Domain.User { Id = "u-team", UserName = "u-team", DisplayName = "Tom Team", IsActive = true },
            new Domain.User { Id = "u-less", UserName = "u-less", DisplayName = "Dee Departmentless", IsActive = true });
        db.EmployeeProfiles.AddRange(
            new Domain.EmployeeProfile { Id = "p-m1", UserId = "m1", DepartmentId = 1 },
            new Domain.EmployeeProfile { Id = "p-team", UserId = "u-team", DepartmentId = 1 },
            new Domain.EmployeeProfile { Id = "p-less", UserId = "u-less", DepartmentId = null });
        var day = new DateTime(2027, 3, 1);
        db.AnnualLeaves.AddRange(
            new Domain.AnnualLeave { Id = "L-team", EmployeeId = "u-team", EmployeeProfileId = "p-team", DepartmentId = 1, LeaveTypeId = 1,
                StartDate = day, EndDate = day, Reason = "r", Status = Domain.AnnualLeaveStatus.Pending },
            new Domain.AnnualLeave { Id = "L-less", EmployeeId = "u-less", EmployeeProfileId = "p-less", DepartmentId = null, LeaveTypeId = 2,
                StartDate = day, EndDate = day, Reason = "r", Status = Domain.AnnualLeaveStatus.AwaitingHrApproval });
        await db.SaveChangesAsync();
    }

    private async Task<List<string>> PendingTitlesAsync(string user, string roles)
    {
        var response = await _client.SendAsync(Req(HttpMethod.Post, "/api/assistant/ask", user, roles,
            "{\"message\":\"what is waiting for my approval\"}"));
        Assert.Equal(System.Net.HttpStatusCode.OK, response.StatusCode);
        var json = System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return json.RootElement.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("title").GetString()!).ToList();
    }

    [Fact]
    public async Task The_role_comes_from_the_signed_in_user_a_manager_never_gets_hr_reach_and_both_roles_is_hr()
    {
        await SeedRoleWorldAsync();

        Assert.Equal(["Tom Team"], await PendingTitlesAsync("m1", AppRoles.Manager));
        Assert.Equal(["Dee Departmentless"], await PendingTitlesAsync("h1", AppRoles.HrAdministrator));
        Assert.Equal(["Dee Departmentless"], await PendingTitlesAsync("m1", AppRoles.Manager + "," + AppRoles.HrAdministrator));
        Assert.Equal(["Dee Departmentless"], await PendingTitlesAsync("m1", AppRoles.HrAdministrator + "," + AppRoles.Manager));
    }

    [Fact]
    public async Task Status_says_claude_is_off_when_no_key_is_configured()
    {
        var response = await _client.SendAsync(Req(HttpMethod.Get, "/api/assistant/status", "hr1", AppRoles.HrAdministrator));
        Assert.Equal(System.Net.HttpStatusCode.OK, response.StatusCode);
        var json = System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.False(json.RootElement.GetProperty("claude").GetBoolean());
    }

    [Fact]
    public async Task An_ask_with_eleven_history_turns_is_a_400()
    {
        var turns = string.Join(",", Enumerable.Range(0, 11).Select(_ => "{\"role\":\"user\",\"text\":\"x\"}"));
        var response = await _client.SendAsync(Req(HttpMethod.Post, "/api/assistant/ask", "hr1", AppRoles.HrAdministrator,
            "{\"message\":\"hi\",\"history\":[" + turns + "]}"));
        Assert.Equal(System.Net.HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task The_twenty_first_ask_in_a_minute_is_429_for_that_user_only()
    {
        for (var i = 0; i < 20; i++)
        {
            var ok = await _client.SendAsync(Req(HttpMethod.Post, "/api/assistant/ask", "hr1", AppRoles.HrAdministrator, "{\"message\":\"hi\"}"));
            Assert.NotEqual(System.Net.HttpStatusCode.TooManyRequests, ok.StatusCode);
        }
        var limited = await _client.SendAsync(Req(HttpMethod.Post, "/api/assistant/ask", "hr1", AppRoles.HrAdministrator, "{\"message\":\"hi\"}"));
        Assert.Equal(System.Net.HttpStatusCode.TooManyRequests, limited.StatusCode);

        var other = await _client.SendAsync(Req(HttpMethod.Post, "/api/assistant/ask", "hr2", AppRoles.HrAdministrator, "{\"message\":\"hi\"}"));
        Assert.NotEqual(System.Net.HttpStatusCode.TooManyRequests, other.StatusCode);
    }

    [Fact]
    public void The_real_host_resolves_the_anthropic_model_which_is_off_without_a_key()
    {
        var model = _factory!.Services.GetRequiredService<Domain.Interfaces.IAssistantModel>();
        Assert.IsType<Infrastructure.Services.Assistant.AnthropicAssistantModel>(model);
        Assert.False(model.IsConfigured);
    }
}

public class AssistantRateLimitPartitionTests
{
    private static Microsoft.AspNetCore.Http.DefaultHttpContext Ctx(string? userId, string ip = "10.0.0.1")
    {
        var c = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        c.Connection.RemoteIpAddress = System.Net.IPAddress.Parse(ip);
        if (userId is not null)
        {
            c.User = new System.Security.Claims.ClaimsPrincipal(new System.Security.Claims.ClaimsIdentity(
                [new System.Security.Claims.Claim(System.Security.Claims.ClaimTypes.NameIdentifier, userId)], "t"));
        }
        return c;
    }

    [Fact]
    public void It_partitions_by_user_and_falls_back_to_the_ip()
    {
        Assert.NotEqual(API.Extensions.AssistantRateLimit.PartitionKey(Ctx("a")), API.Extensions.AssistantRateLimit.PartitionKey(Ctx("b")));
        Assert.Equal(API.Extensions.AssistantRateLimit.PartitionKey(Ctx("a", "1.1.1.1")), API.Extensions.AssistantRateLimit.PartitionKey(Ctx("a", "2.2.2.2")));
        Assert.Equal("ip:10.0.0.1", API.Extensions.AssistantRateLimit.PartitionKey(Ctx(null)));
        Assert.Equal(20, API.Extensions.AssistantRateLimit.PermitLimit);
    }

    [Fact]
    public void Only_ask_carries_the_policy()
    {
        var ask = typeof(AssistantController).GetMethod(nameof(AssistantController.Ask))!;
        Assert.Equal("assistant", ask.GetCustomAttribute<Microsoft.AspNetCore.RateLimiting.EnableRateLimitingAttribute>()!.PolicyName);
        Assert.Null(typeof(AssistantController).GetMethod(nameof(AssistantController.Suggestions))!
            .GetCustomAttribute<Microsoft.AspNetCore.RateLimiting.EnableRateLimitingAttribute>());
    }
}

internal sealed class ProductionHostFactoryWithAuth : Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program>
{
    protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder builder)
    {
        builder.UseEnvironment("Production");
        builder.UseSetting("ConnectionStrings:DefaultConnection", string.Empty);
        builder.UseSetting("Seed:Enabled", "false");
        builder.UseSetting("Seed:DemoData", "false");
        builder.UseSetting("AllowedHosts", "*");
        builder.UseSetting("Assistant:Claude:ApiKey", string.Empty);
        var dbName = $"assistant-host-{Guid.NewGuid()}";
        builder.ConfigureServices(services =>
        {
            foreach (var h in services.Where(s => s.ServiceType == typeof(Microsoft.Extensions.Hosting.IHostedService)
                && (s.ImplementationType == typeof(API.BackgroundServices.ReminderBackgroundService)
                    || s.ImplementationType == typeof(API.BackgroundServices.LeaveBalanceResyncService))).ToList())
                services.Remove(h);

            foreach (var r in services.Where(s => s.ServiceType == typeof(Persistence.AppDbContext)
                || s.ServiceType == typeof(Microsoft.EntityFrameworkCore.DbContextOptions)
                || (s.ServiceType.IsGenericType && s.ServiceType.GenericTypeArguments.Contains(typeof(Persistence.AppDbContext)))).ToList())
                services.Remove(r);
            services.AddDbContext<Persistence.AppDbContext>((sp, o) => o
                .UseInMemoryDatabase(dbName)
                .AddInterceptors(sp.GetRequiredService<Persistence.Interceptors.AuditingSaveChangesInterceptor>()));

            services.AddAuthentication(HeaderAuthHandler.Scheme)
                .AddScheme<Microsoft.AspNetCore.Authentication.AuthenticationSchemeOptions, HeaderAuthHandler>(HeaderAuthHandler.Scheme, _ => { });
            services.PostConfigure<Microsoft.AspNetCore.Authentication.AuthenticationOptions>(o =>
            {
                o.DefaultScheme = HeaderAuthHandler.Scheme;
                o.DefaultAuthenticateScheme = HeaderAuthHandler.Scheme;
                o.DefaultChallengeScheme = HeaderAuthHandler.Scheme;
                o.DefaultForbidScheme = HeaderAuthHandler.Scheme;
            });
        });
    }
}
