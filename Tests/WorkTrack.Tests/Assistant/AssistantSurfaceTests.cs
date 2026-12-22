using System.Reflection;
using API.Controllers;
using Application.Assistant;
using Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace WorkTrack.Tests.Assistant;

public class AssistantSurfaceTests
{
    [Fact]
    public void The_controller_admits_the_hr_administrator_only()
    {
        var gate = typeof(AssistantController).GetCustomAttribute<AuthorizeAttribute>();
        Assert.NotNull(gate);
        Assert.Equal(AppRoles.HrAdministrator, gate!.Roles);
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
