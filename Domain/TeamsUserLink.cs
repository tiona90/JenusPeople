namespace Domain;

/// <summary>
/// A WorkTrack account linked to a Microsoft Teams user, and the personal chat the
/// bot holds with them. One row per account.
///
/// Written the first time someone messages the bot (or installs the app) from the
/// configured tenant: the bot asks Teams for the member's directory email and
/// matches it against <see cref="User.Email"/>. Nothing is typed by the user, so a
/// link is only as trustworthy as the tenant check in front of it —
/// <c>Teams:TenantId</c> is required, and an activity from any other tenant is
/// never linked.
///
/// <see cref="ConversationId"/> and <see cref="ServiceUrl"/> are what a proactive
/// message (a reminder card) is sent to; both are refreshed on every activity,
/// because Teams may move a tenant to another service URL. Deleting the user
/// deletes the link (cascade), so it needs no unpicking in <c>DeleteAdminUser</c>.
/// </summary>
public class TeamsUserLink
{
    public const int IdMaxLength = 256;
    public const int ServiceUrlMaxLength = 512;

    /// <summary>The WorkTrack account (<see cref="User.Id"/>). Also the key.</summary>
    public string UserId { get; set; } = string.Empty;
    public User? User { get; set; }

    /// <summary>The Entra ID object id of the Teams user (<c>from.aadObjectId</c>). Unique.</summary>
    public string AadObjectId { get; set; } = string.Empty;

    /// <summary>The Teams channel account id (<c>29:…</c>) the bot addresses them by.</summary>
    public string TeamsUserId { get; set; } = string.Empty;

    /// <summary>The Entra tenant the link was made in.</summary>
    public string TenantId { get; set; } = string.Empty;

    /// <summary>The bot's personal (1:1) conversation with them.</summary>
    public string ConversationId { get; set; } = string.Empty;

    /// <summary>Where Bot Framework replies for this conversation are posted.</summary>
    public string ServiceUrl { get; set; } = string.Empty;

    public DateTime LinkedAtUtc { get; set; }
    public DateTime LastSeenAtUtc { get; set; }
}
