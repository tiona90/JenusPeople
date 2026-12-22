using Application.Assistant.Support;
using Application.EmployeeProfiles.Queries;
using Application.Settings.Support;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Assistant.Intents;

/// <summary>Whose pooled annual leave HR should have a word about, in the caller's departments.</summary>
public sealed class LowBalancesIntent(AppDbContext context, ISender sender) : IAssistantIntent
{
    public IntentDefinition Definition => HrIntentDefinitions.LowBalances;

    public async Task<AssistantAnswer> RunAsync(AssistantCaller caller, string? argument, CancellationToken ct)
    {
        var profiles = await sender.Send(new GetEmployeeProfileList.Query
        {
            RequestingUserId = caller.UserId,
            IsManager = true,
            NowUtc = caller.NowUtc,
        }, ct);

        var settings = await context.AppSettings.AsNoTracking().FirstOrDefaultAsync(ct);
        var today = WorkingWeek.TodayLocal(settings, caller.NowUtc);
        var rows = BalanceWatch.Build(profiles, today, settings?.LeaveYearStartMonth ?? 1);

        var items = rows.Select(r => new AssistantItem(
            r.Profile.DisplayName,
            r.Flag == "low"
                ? $"{BalanceWatch.Days(r.Balance)} of {BalanceWatch.Days(r.Entitlement)} days left"
                : $"only {BalanceWatch.Days(r.Entitlement - r.Balance)} of {BalanceWatch.Days(r.Entitlement)} days used",
            null)).ToList();

        var text = items.Count == 0
            ? "Nobody's leave balance needs a word right now."
            : $"{items.Count} to watch";
        return new AssistantAnswer(Definition.Id, text, items, []);
    }
}
