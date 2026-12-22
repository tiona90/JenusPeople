using Application.Assistant.Claude;
using Domain.Interfaces;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Application.Assistant;

public static class AssistantRegistration
{
    /// <summary>
    /// The single place assistant intents are registered, as scoped
    /// <see cref="IAssistantIntent"/>, in suggestion-chip order: pending-approvals,
    /// away-today, away-next-week, low-balances, attendance-issues,
    /// timesheets-missing, person-balance. Each intent is also offered to the
    /// model as an <see cref="IAssistantTool"/>. Each intent task adds its own line.
    /// </summary>
    public static IServiceCollection AddAssistantIntents(this IServiceCollection services)
    {
        services.AddIntent<Intents.PendingApprovalsIntent>();
        services.AddIntent<Intents.AwayTodayIntent>();
        services.AddIntent<Intents.AwayNextWeekIntent>();
        services.AddIntent<Intents.LowBalancesIntent>();
        services.AddIntent<Intents.AttendanceIssuesIntent>();
        services.AddIntent<Intents.TimesheetsMissingIntent>();
        services.AddIntent<Intents.PersonBalanceIntent>();

        // Claude-mode only: not an intent, so no keyword or suggestion chip.
        services.AddScoped<IAssistantTool, Tools.ProjectHoursTool>();
        services.AddScoped<IAssistantTool, Tools.ListProjectsTool>();
        services.AddScoped<IAssistantTool, Tools.PersonLeaveHistoryTool>();
        services.AddScoped<IAssistantTool, Tools.PersonTimesheetsTool>();
        services.AddScoped<IAssistantTool, Tools.UpcomingBirthdaysAnniversariesTool>();
        services.AddScoped<IAssistantTool, Tools.HeadcountByDepartmentTool>();
        services.AddScoped<IAssistantTool, Tools.LeaveTakenByTypeTool>();

        services.AddScoped<ClaudeAssistant>();
        // Infrastructure registers the real model with AddSingleton, which wins over this in either order.
        services.TryAddSingleton<IAssistantModel, NullAssistantModel>();
        return services;
    }

    private static void AddIntent<T>(this IServiceCollection services) where T : class, IAssistantIntent
    {
        services.AddScoped<T>();
        services.AddScoped<IAssistantIntent>(sp => sp.GetRequiredService<T>());
        services.AddScoped<IAssistantTool>(sp => new IntentTool(sp.GetRequiredService<T>()));
    }
}
