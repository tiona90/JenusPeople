using System.Text.Json.Nodes;

namespace Domain.Interfaces;

/// <summary>
/// The outbound half of the Teams bot: Bot Framework's connector REST API.
/// Implemented in Infrastructure (it needs the bot's Entra credentials); the
/// conversation logic lives in <c>Application.Teams</c>.
/// </summary>
public interface ITeamsConnector
{
    /// <summary>False until <c>Teams:AppId</c>, <c>Teams:AppPassword</c> and <c>Teams:TenantId</c> are all set. Nothing is sent, and the endpoint answers 404, while false.</summary>
    bool IsConfigured { get; }

    /// <summary>The one tenant the bot serves. Activities from any other are ignored.</summary>
    string? TenantId { get; }

    /// <summary>The directory details of one member of a conversation — how a Teams user is matched to an account. Null when Teams does not know them.</summary>
    Task<TeamsMember?> GetMemberAsync(string serviceUrl, string conversationId, string memberId, CancellationToken ct);

    /// <summary>Posts a message (text, an Adaptive Card, or both) into a conversation. Returns false, without throwing, when Teams refuses it.</summary>
    Task<bool> SendAsync(string serviceUrl, string conversationId, TeamsOutgoingMessage message, CancellationToken ct);
}

/// <summary>Validates the bearer token Bot Framework puts on every call to the messaging endpoint.</summary>
public interface ITeamsRequestAuthenticator
{
    /// <summary>True only for a token Bot Framework issued to this bot, for <paramref name="serviceUrl"/>.</summary>
    Task<bool> IsAuthenticAsync(string? authorizationHeader, string? serviceUrl, CancellationToken ct);
}

public sealed record TeamsMember(string Id, string? AadObjectId, string? Email, string? UserPrincipalName, string? Name);

/// <summary>What the bot says. <paramref name="Card"/> is an Adaptive Card body (the JSON object, not its envelope).</summary>
public sealed record TeamsOutgoingMessage(string? Text, JsonObject? Card = null);
