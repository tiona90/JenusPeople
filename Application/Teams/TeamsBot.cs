using System.Text.Json;
using System.Text.Json.Nodes;
using Application.Attendance.Commands;
using Application.Attendance.DTOs;
using Application.Attendance.Queries;
using Application.Attendance.Support;
using Application.Core;
using Domain.Interfaces;
using MediatR;
using Microsoft.Extensions.Logging;
using Persistence;

namespace Application.Teams;

/// <summary>
/// The Teams bot: check in, take a break, come back and check out from a personal
/// chat, typed or with the card's buttons.
///
/// Every action goes through the same MediatR commands the app's topbar widget
/// calls (<see cref="CheckIn"/>, <see cref="StartBreak"/>, <see cref="EndBreak"/>,
/// <see cref="CheckOut"/>), so the bot adds no attendance rule of its own: what the
/// app refuses ("Already checked in.") the bot refuses, in the same words.
///
/// It answers only in a personal chat, only on the msteams channel, and only for
/// the configured tenant. Anything else is ignored without a reply — a stranger's
/// tenant gets no hint the bot exists.
/// </summary>
public sealed class TeamsBot(
    AppDbContext db,
    IMediator mediator,
    ITeamsConnector connector,
    TeamsAccountLinker linker,
    ILogger<TeamsBot> logger)
{
    public const string PersonalChatOnlyMessage = "Message me in a personal chat and I'll take care of your attendance there.";

    public const string HelpMessage =
        "I can record your attendance. Type **check in**, **break**, **back** or **check out**, "
        + "or use the buttons below. Type **status** to see where you stand.";

    public static string WelcomeMessage(string? name) =>
        $"Hi{(string.IsNullOrWhiteSpace(name) ? "" : " " + name.Split(' ')[0])}! I'm the Jenus People bot. "
        + "I'll remind you to check in and out here, and you can do both without opening the app.";

    /// <summary>
    /// Handles one activity. Returns the body of the HTTP response for an
    /// <c>adaptiveCard/action</c> invoke (the card that replaces the pressed one);
    /// null for everything else, whose replies are posted through the connector.
    /// </summary>
    public async Task<JsonObject?> HandleAsync(TeamsActivity activity, CancellationToken ct, DateTime? nowUtc = null)
    {
        if (!connector.IsConfigured) return null;

        if (!string.Equals(activity.ChannelId, "msteams", StringComparison.OrdinalIgnoreCase)
            || string.IsNullOrWhiteSpace(connector.TenantId)
            || !string.Equals(activity.TenantId, connector.TenantId, StringComparison.OrdinalIgnoreCase))
        {
            logger.LogWarning("Teams activity ignored: channel {Channel}, tenant {Tenant} is not the configured one.",
                activity.ChannelId, activity.TenantId);
            return null;
        }

        var now = nowUtc ?? DateTime.UtcNow;

        switch (activity.Type)
        {
            case "invoke" when activity.Name == "adaptiveCard/action":
                return InvokeResponse(await AnswerAsync(activity, TeamsCommand.FromVerb(ReadVerb(activity.Value)), null, now, ct));

            case "message":
                if (!activity.IsPersonal)
                {
                    await ReplyAsync(activity, new TeamsOutgoingMessage(PersonalChatOnlyMessage), ct);
                    return null;
                }
                var kind = TeamsCommand.FromText(activity.Text);
                var card = await AnswerAsync(activity, kind, kind == TeamsCommandKind.Help ? HelpMessage : null, now, ct);
                await ReplyAsync(activity, new TeamsOutgoingMessage(null, card), ct);
                return null;

            case "conversationUpdate" when activity.IsPersonal && BotWasAdded(activity):
                var welcome = await AnswerAsync(activity, TeamsCommandKind.Status, WelcomeMessage(activity.From?.Name), now, ct);
                await ReplyAsync(activity, new TeamsOutgoingMessage(null, welcome), ct);
                return null;

            default:
                return null;
        }
    }

    // The card for one command, from linking the caller through to the outcome.
    private async Task<JsonObject> AnswerAsync(TeamsActivity activity, TeamsCommandKind kind, string? lead, DateTime now, CancellationToken ct)
    {
        if (!activity.IsPersonal) return TeamsAttendanceCard.Message(PersonalChatOnlyMessage);

        var who = await linker.ResolveAsync(activity, now, ct);
        if (who.User is null) return TeamsAttendanceCard.Message(who.Refusal ?? TeamsAccountLinker.DeactivatedMessage, isProblem: true);
        var userId = who.User.Id;

        Result<TodayStateDto> result = kind switch
        {
            TeamsCommandKind.CheckIn => await mediator.Send(new CheckIn.Command { RequestingUserId = userId }, ct),
            TeamsCommandKind.CheckOut => await mediator.Send(new CheckOut.Command { RequestingUserId = userId }, ct),
            TeamsCommandKind.StartBreak => await mediator.Send(new StartBreak.Command { RequestingUserId = userId }, ct),
            TeamsCommandKind.EndBreak => await mediator.Send(new EndBreak.Command { RequestingUserId = userId }, ct),
            _ => await mediator.Send(new GetTodayState.Query { RequestingUserId = userId }, ct),
        };

        var schedule = await WorkingDaySchedule.LoadAsync(db, ct);

        if (result.IsSuccess && result.Value is { } today)
            return TeamsAttendanceCard.Build(today, schedule, lead ?? Confirmation(kind, today, schedule));

        // Refused (e.g. "Already checked in."): say why, on the card as it stands.
        var current = kind is TeamsCommandKind.Status or TeamsCommandKind.Help
            ? result
            : await mediator.Send(new GetTodayState.Query { RequestingUserId = userId }, ct);
        return current.IsSuccess && current.Value is { } state
            ? TeamsAttendanceCard.Build(state, schedule, result.Error, noticeIsProblem: true)
            : TeamsAttendanceCard.Message(string.IsNullOrWhiteSpace(result.Error) ? "Something went wrong." : result.Error, isProblem: true);
    }

    private static string? Confirmation(TeamsCommandKind kind, TodayStateDto today, WorkingDaySchedule schedule)
    {
        string At(DateTime? utc) => utc is { } u ? TeamsAttendanceCard.Clock(u, schedule) : "now";
        var last = today.Events.Count > 0 ? today.Events[^1].At : (DateTime?)null;
        return kind switch
        {
            TeamsCommandKind.CheckIn => $"Checked in at {At(last)}.",
            TeamsCommandKind.StartBreak => $"Break started at {At(today.OnBreakSince ?? last)}.",
            TeamsCommandKind.EndBreak => $"Welcome back. Break ended at {At(last)}.",
            TeamsCommandKind.CheckOut => $"Checked out at {At(today.CheckOutAt ?? last)}. You worked {TeamsAttendanceCard.Duration(today.WorkedMinutes)} today.",
            _ => null,
        };
    }

    private async Task ReplyAsync(TeamsActivity activity, TeamsOutgoingMessage message, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(activity.ServiceUrl) || string.IsNullOrWhiteSpace(activity.Conversation?.Id)) return;
        if (!await connector.SendAsync(activity.ServiceUrl, activity.Conversation.Id, message, ct))
            logger.LogWarning("Teams reply to conversation {Conversation} was not delivered.", activity.Conversation.Id);
    }

    private static bool BotWasAdded(TeamsActivity activity) =>
        activity.MembersAdded?.Any(m => m.Id is not null && m.Id == activity.Recipient?.Id) == true;

    private static string? ReadVerb(JsonElement? value)
    {
        if (value is not { ValueKind: JsonValueKind.Object } v) return null;
        if (!v.TryGetProperty("action", out var action) || action.ValueKind != JsonValueKind.Object) return null;
        return action.TryGetProperty("verb", out var verb) && verb.ValueKind == JsonValueKind.String ? verb.GetString() : null;
    }

    // Universal Actions: the invoke is answered with the card that replaces the pressed one.
    private static JsonObject InvokeResponse(JsonObject card) => new()
    {
        ["statusCode"] = 200,
        ["type"] = "application/vnd.microsoft.card.adaptive",
        ["value"] = card,
    };
}
