using MediatR;
using Persistence;

namespace Application.Assistant.Intents;

public sealed class AwayTodayIntent(AppDbContext context, ISender sender) : IAssistantIntent
{
    public IntentDefinition Definition => HrIntentDefinitions.AwayToday;

    public async Task<AssistantAnswer> RunAsync(AssistantCaller caller, string? argument, CancellationToken ct)
    {
        var today = await HrAwayList.TodayAsync(context, caller, ct);
        return await HrAwayList.RunAsync(sender, caller, Definition.Id, today, today, "today", ct);
    }
}
