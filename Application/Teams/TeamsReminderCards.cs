using Application.Attendance.Support;
using Domain.Interfaces;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Persistence;

namespace Application.Teams;

/// <summary>
/// The check-in and check-out reminders, as a Teams card with the button on it.
///
/// <c>ReminderDispatcher</c> decides who is reminded — working day, leave,
/// administrators, deactivated accounts all stay its rules — and hands the list
/// here first. Whoever has a linked personal chat gets the card; the dispatcher
/// emails only the rest, so nobody is told twice. A card Teams refuses (the user
/// removed the app, say) counts as not sent, and that person is emailed instead.
///
/// The card is sent whether or not <c>AppSettings.EmailNotificationsEnabled</c> is
/// on: that switch is about email, and the Teams channel exists only once the app
/// has been configured and installed on purpose.
/// </summary>
public sealed class TeamsReminderCards(AppDbContext db, ITeamsConnector connector, ILogger<TeamsReminderCards> logger)
{
    public const string CheckInNotice = "Good morning! You haven't checked in yet.";
    public const string CheckOutNotice = "You're still checked in. Check out before you finish for the day.";

    public bool IsEnabled => connector.IsConfigured;

    /// <summary>Sends the attendance card to every linked user among <paramref name="userIds"/>; returns those it reached.</summary>
    public async Task<HashSet<string>> SendAsync(IReadOnlyCollection<string> userIds, string notice, CancellationToken ct)
    {
        var reached = new HashSet<string>(StringComparer.Ordinal);
        if (!connector.IsConfigured || userIds.Count == 0) return reached;

        var ids = userIds.ToList();
        var links = await db.TeamsUserLinks.AsNoTracking()
            .Where(l => ids.Contains(l.UserId) && l.ConversationId != "" && l.ServiceUrl != "")
            .ToListAsync(ct);
        if (links.Count == 0) return reached;

        var linkedIds = links.Select(l => l.UserId).ToList();
        var profiles = await db.EmployeeProfiles.AsNoTracking()
            .Where(p => linkedIds.Contains(p.UserId))
            .Select(p => new { p.Id, p.UserId })
            .ToListAsync(ct);
        var profileByUser = profiles.GroupBy(p => p.UserId).ToDictionary(g => g.Key, g => g.First().Id);

        var schedule = await WorkingDaySchedule.LoadAsync(db, ct);
        var now = DateTime.UtcNow;

        foreach (var link in links)
        {
            if (!profileByUser.TryGetValue(link.UserId, out var profileId)) continue;
            try
            {
                var today = await AttendanceDay.BuildTodayStateAsync(db, profileId, now, ct);
                var card = TeamsAttendanceCard.Build(today, schedule, notice);
                if (await connector.SendAsync(link.ServiceUrl, link.ConversationId, new Domain.Interfaces.TeamsOutgoingMessage(null, card), ct))
                    reached.Add(link.UserId);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Teams reminder card to user {UserId} failed; they will be emailed instead.", link.UserId);
            }
        }
        return reached;
    }
}
