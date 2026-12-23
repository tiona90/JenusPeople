using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Domain.Interfaces;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Infrastructure.Services.Teams;

/// <summary>
/// Bot Framework's connector REST API, the two calls the bot needs: read a
/// conversation member (to match them to an account) and post a message.
///
/// Every call carries the bot's own access token, so the service URL it is sent
/// to has to be Microsoft's. The URL comes from an authenticated activity (and the
/// token validator ties a Bot Framework token to it), but it is checked against
/// <see cref="IsTrustedServiceUrl"/> as well, so a stored link or a future bug can
/// never hand the token to another host.
/// </summary>
public sealed class TeamsConnectorClient(
    HttpClient http,
    TeamsTokenProvider tokens,
    IOptions<TeamsOptions> options,
    ILogger<TeamsConnectorClient> logger) : ITeamsConnector
{
    private const string CardContentType = "application/vnd.microsoft.card.adaptive";

    public bool IsConfigured => options.Value.IsConfigured;
    public string? TenantId => options.Value.TenantId?.Trim();

    public async Task<TeamsMember?> GetMemberAsync(string serviceUrl, string conversationId, string memberId, CancellationToken ct)
    {
        if (!IsConfigured || !IsTrustedServiceUrl(serviceUrl)) return null;

        using var request = new HttpRequestMessage(HttpMethod.Get,
            $"{serviceUrl.TrimEnd('/')}/v3/conversations/{Uri.EscapeDataString(conversationId)}/members/{Uri.EscapeDataString(memberId)}");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", await tokens.GetTokenAsync(ct));

        using var response = await http.SendAsync(request, ct);
        if (!response.IsSuccessStatusCode)
        {
            logger.LogWarning("Teams member lookup failed: {Status}.", (int)response.StatusCode);
            return null;
        }

        using var doc = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(ct), cancellationToken: ct);
        var root = doc.RootElement;
        return new TeamsMember(
            Read(root, "id") ?? memberId,
            Read(root, "aadObjectId") ?? Read(root, "objectId"),
            Read(root, "email"),
            Read(root, "userPrincipalName"),
            Read(root, "name"));
    }

    public async Task<bool> SendAsync(string serviceUrl, string conversationId, TeamsOutgoingMessage message, CancellationToken ct)
    {
        if (!IsConfigured || !IsTrustedServiceUrl(serviceUrl)) return false;

        var activity = new JsonObject { ["type"] = "message" };
        if (!string.IsNullOrWhiteSpace(message.Text)) activity["text"] = message.Text;
        if (message.Card is not null)
        {
            activity["attachments"] = new JsonArray
            {
                new JsonObject { ["contentType"] = CardContentType, ["content"] = message.Card.DeepClone() },
            };
        }

        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post,
                $"{serviceUrl.TrimEnd('/')}/v3/conversations/{Uri.EscapeDataString(conversationId)}/activities")
            {
                Content = JsonContent.Create(activity),
            };
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", await tokens.GetTokenAsync(ct));

            using var response = await http.SendAsync(request, ct);
            if (response.IsSuccessStatusCode) return true;
            logger.LogWarning("Teams message to conversation {Conversation} refused: {Status}.", conversationId, (int)response.StatusCode);
            return false;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "Teams message to conversation {Conversation} failed.", conversationId);
            return false;
        }
    }

    /// <summary>
    /// Bot Framework's service URLs: <c>smba.trafficmanager.net</c> (Teams' regional
    /// endpoints, as a path: <c>/emea/</c>, <c>/amer/</c>…) and <c>*.botframework.com</c>,
    /// over HTTPS. Exactly that trafficmanager host: any Azure customer can claim
    /// another <c>*.trafficmanager.net</c> name.
    /// </summary>
    public static bool IsTrustedServiceUrl(string? serviceUrl)
    {
        if (!Uri.TryCreate(serviceUrl, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps) return false;
        var host = uri.Host.ToLowerInvariant();
        return host == "smba.trafficmanager.net"
               || host == "botframework.com"
               || host.EndsWith(".botframework.com", StringComparison.Ordinal);
    }

    private static string? Read(JsonElement root, string name) =>
        root.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
}
