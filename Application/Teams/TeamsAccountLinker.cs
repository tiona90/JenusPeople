using Domain;
using Domain.Interfaces;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Teams;

/// <summary>
/// Who a Teams user is in WorkTrack.
///
/// A known Entra object id resolves through its <see cref="TeamsUserLink"/>. An
/// unknown one is linked on the spot: the bot asks Teams for the member's
/// directory email (and UPN) and matches it against <see cref="User.Email"/>,
/// case-insensitively. That is safe only because the caller has already refused
/// every activity from outside the configured tenant (<see cref="TeamsBot"/>):
/// inside it, the directory is the company's own, and its email is not something
/// the user can type.
///
/// A deactivated account is refused on every activity, not just at linking, so
/// switching somebody off stops the bot answering them the same minute.
/// </summary>
public sealed class TeamsAccountLinker(AppDbContext db, ITeamsConnector connector)
{
    public const string NoAccountMessage =
        "I couldn't find a Jenus People account for your Microsoft email{0}. Ask your administrator to check the email on your account.";
    public const string DeactivatedMessage = "Your Jenus People account is deactivated.";
    public const string AdministratorMessage =
        "Attendance isn't recorded for administrators, so there is nothing for me to do here.";

    public sealed record Outcome(User? User, string? Refusal);

    public async Task<Outcome> ResolveAsync(TeamsActivity activity, DateTime nowUtc, CancellationToken ct)
    {
        var aadObjectId = activity.From?.AadObjectId;
        var teamsUserId = activity.From?.Id;
        var conversationId = activity.Conversation?.Id;
        var serviceUrl = activity.ServiceUrl;
        if (string.IsNullOrWhiteSpace(aadObjectId) || string.IsNullOrWhiteSpace(teamsUserId)
            || string.IsNullOrWhiteSpace(conversationId) || string.IsNullOrWhiteSpace(serviceUrl))
            return new Outcome(null, string.Format(NoAccountMessage, ""));

        var link = await db.TeamsUserLinks.FirstOrDefaultAsync(l => l.AadObjectId == aadObjectId, ct);
        User? user;

        if (link is not null)
        {
            user = await db.Users.FirstOrDefaultAsync(u => u.Id == link.UserId, ct);
        }
        else
        {
            var member = await connector.GetMemberAsync(serviceUrl, conversationId, teamsUserId, ct);
            var candidates = new[] { member?.Email, member?.UserPrincipalName }
                .Where(e => !string.IsNullOrWhiteSpace(e))
                .Select(e => e!.Trim().ToUpperInvariant())
                .Distinct()
                .ToList();
            if (candidates.Count == 0)
                return new Outcome(null, string.Format(NoAccountMessage, ""));

            user = await db.Users.FirstOrDefaultAsync(u => u.Email != null && candidates.Contains(u.Email.ToUpper()), ct);
            if (user is null)
                return new Outcome(null, string.Format(NoAccountMessage, $" ({member?.Email ?? member?.UserPrincipalName})"));

            // A user is linked once. A second Entra identity carrying the same email
            // (an account recreated in the directory) takes the link over.
            link = await db.TeamsUserLinks.FirstOrDefaultAsync(l => l.UserId == user.Id, ct);
            if (link is null)
            {
                link = new TeamsUserLink { UserId = user.Id, LinkedAtUtc = nowUtc };
                db.TeamsUserLinks.Add(link);
            }
            link.AadObjectId = aadObjectId;
            link.TenantId = activity.TenantId ?? string.Empty;
        }

        if (user is null) return new Outcome(null, string.Format(NoAccountMessage, ""));
        if (!user.IsActive) return new Outcome(null, DeactivatedMessage);

        // The personal chat is where reminders go; only it is remembered.
        if (activity.IsPersonal)
        {
            link.TeamsUserId = teamsUserId;
            link.ConversationId = conversationId;
            link.ServiceUrl = serviceUrl;
        }
        link.LastSeenAtUtc = nowUtc;
        await db.SaveChangesAsync(ct);

        var isAdministrator = await db.UserRoles
            .AnyAsync(ur => ur.UserId == user.Id && ur.Role != null && AppRoles.Administrators.Contains(ur.Role.Name!), ct);
        if (isAdministrator) return new Outcome(null, AdministratorMessage);

        return new Outcome(user, null);
    }
}
