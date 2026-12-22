using MediatR;
using Persistence;

namespace Application.Assistant.Intents;

public sealed class AwayNextWeekIntent(AppDbContext context, ISender sender) : IAssistantIntent
{
    public IntentDefinition Definition => HrIntentDefinitions.AwayNextWeek;

    public IReadOnlyList<AssistantRole> Roles => AssistantRoleSets.HrAndManager;

    public async Task<AssistantAnswer> RunAsync(AssistantCaller caller, string? argument, CancellationToken ct)
    {
        var today = await HrAwayList.TodayAsync(context, caller, ct);
        // Monday-to-Sunday week after the one containing today.
        var daysSinceMonday = ((int)today.DayOfWeek + 6) % 7;
        var nextMonday = today.AddDays(7 - daysSinceMonday);
        return await HrAwayList.RunAsync(
            sender, caller, Definition.Id, nextMonday, nextMonday.AddDays(6), "next week", ct);
    }
}
