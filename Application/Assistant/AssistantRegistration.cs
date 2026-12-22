using Microsoft.Extensions.DependencyInjection;

namespace Application.Assistant;

public static class AssistantRegistration
{
    /// <summary>
    /// The single place assistant intents are registered, as scoped
    /// <see cref="IAssistantIntent"/>, in suggestion-chip order: pending-approvals,
    /// away-today, away-next-week, low-balances, attendance-issues,
    /// timesheets-missing, person-balance. Each intent task adds its own line.
    /// </summary>
    public static IServiceCollection AddAssistantIntents(this IServiceCollection services)
    {
        return services;
    }
}
