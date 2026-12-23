namespace Infrastructure.Services.Teams;

/// <summary>
/// The <c>Teams</c> section: the bot's Entra app registration (single-tenant).
/// All three are required; with any missing the bot is off — the endpoint answers
/// 404 and reminders stay on email. See docs/teams/README.md for where each comes from.
/// </summary>
public sealed class TeamsOptions
{
    public const string SectionName = "Teams";

    /// <summary>The Microsoft App ID of the Azure Bot (its Entra app registration's client id).</summary>
    public string? AppId { get; set; }

    /// <summary>A client secret of that app registration. Keep it out of source control.</summary>
    public string? AppPassword { get; set; }

    /// <summary>The company's Entra tenant id. The bot answers nobody outside it.</summary>
    public string? TenantId { get; set; }

    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(AppId) && !string.IsNullOrWhiteSpace(AppPassword) && !string.IsNullOrWhiteSpace(TenantId);
}
