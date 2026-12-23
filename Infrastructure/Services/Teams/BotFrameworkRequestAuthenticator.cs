using Domain.Interfaces;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;

namespace Infrastructure.Services.Teams;

/// <summary>
/// Checks the bearer token on a call to <c>/api/teams/messages</c>. The endpoint is
/// anonymous to ASP.NET (Microsoft has no cookie), so this is the whole of its
/// authentication: a request without a token Bot Framework signed for this bot's
/// App ID is answered 401 and never reaches <c>TeamsBot</c>.
///
/// Two issuers are accepted, each against its own published signing keys:
/// Bot Framework's channel service (<c>https://api.botframework.com</c>), which is
/// what Teams sends today, and the company tenant's Entra ID, which a
/// single-tenant bot may also receive. A Bot Framework token names the service URL
/// it was issued for (<c>serviceurl</c>), and it must match the activity's — that is
/// what makes it safe for the connector to send its own token there later.
/// </summary>
public sealed class BotFrameworkRequestAuthenticator : ITeamsRequestAuthenticator
{
    private const string BotFrameworkIssuer = "https://api.botframework.com";
    private const string BotFrameworkMetadata = "https://login.botframework.com/v1/.well-known/openidconfiguration";

    private readonly IOptions<TeamsOptions> _options;
    private readonly ILogger<BotFrameworkRequestAuthenticator> _logger;
    private readonly JsonWebTokenHandler _handler = new();
    private readonly ConfigurationManager<OpenIdConnectConfiguration> _botFramework;
    private readonly Lazy<ConfigurationManager<OpenIdConnectConfiguration>?> _entra;

    public BotFrameworkRequestAuthenticator(IOptions<TeamsOptions> options, ILogger<BotFrameworkRequestAuthenticator> logger)
    {
        _options = options;
        _logger = logger;
        _botFramework = new ConfigurationManager<OpenIdConnectConfiguration>(
            BotFrameworkMetadata, new OpenIdConnectConfigurationRetriever(), new HttpDocumentRetriever { RequireHttps = true });
        _entra = new Lazy<ConfigurationManager<OpenIdConnectConfiguration>?>(() =>
            string.IsNullOrWhiteSpace(options.Value.TenantId)
                ? null
                : new ConfigurationManager<OpenIdConnectConfiguration>(
                    $"https://login.microsoftonline.com/{options.Value.TenantId!.Trim()}/v2.0/.well-known/openid-configuration",
                    new OpenIdConnectConfigurationRetriever(), new HttpDocumentRetriever { RequireHttps = true }));
    }

    public async Task<bool> IsAuthenticAsync(string? authorizationHeader, string? serviceUrl, CancellationToken ct)
    {
        var o = _options.Value;
        if (!o.IsConfigured) return false;
        if (string.IsNullOrWhiteSpace(authorizationHeader)
            || !authorizationHeader.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)) return false;

        var token = authorizationHeader["Bearer ".Length..].Trim();
        if (!_handler.CanReadToken(token)) return false;

        string issuer;
        try { issuer = _handler.ReadJsonWebToken(token).Issuer; }
        catch (ArgumentException) { return false; }

        var tenant = o.TenantId!.Trim();
        var entraIssuers = new[]
        {
            $"https://sts.windows.net/{tenant}/",
            $"https://login.microsoftonline.com/{tenant}/v2.0",
        };

        ConfigurationManager<OpenIdConnectConfiguration>? metadata;
        bool isBotFramework;
        if (issuer == BotFrameworkIssuer) { metadata = _botFramework; isBotFramework = true; }
        else if (entraIssuers.Contains(issuer, StringComparer.OrdinalIgnoreCase)) { metadata = _entra.Value; isBotFramework = false; }
        else return false;
        if (metadata is null) return false;

        try
        {
            var config = await metadata.GetConfigurationAsync(ct);
            var result = await _handler.ValidateTokenAsync(token, new TokenValidationParameters
            {
                ValidIssuer = issuer,
                ValidAudiences = [o.AppId!.Trim(), $"api://{o.AppId!.Trim()}"],
                IssuerSigningKeys = config.SigningKeys,
                ValidateIssuerSigningKey = true,
                RequireSignedTokens = true,
                RequireExpirationTime = true,
                ValidateLifetime = true,
                ClockSkew = TimeSpan.FromMinutes(5),
            });
            if (!result.IsValid)
            {
                _logger.LogWarning(result.Exception, "Teams request refused: token did not validate.");
                return false;
            }

            if (isBotFramework)
            {
                var claimed = result.Claims.TryGetValue("serviceurl", out var s) ? s as string : null;
                if (!SameServiceUrl(claimed, serviceUrl))
                {
                    _logger.LogWarning("Teams request refused: token service URL {Claimed} does not match the activity's.", claimed);
                    return false;
                }
            }
            return true;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogWarning(ex, "Teams request refused: could not validate the token.");
            return false;
        }
    }

    private static bool SameServiceUrl(string? a, string? b) =>
        !string.IsNullOrWhiteSpace(a) && !string.IsNullOrWhiteSpace(b)
        && string.Equals(a.TrimEnd('/'), b.TrimEnd('/'), StringComparison.OrdinalIgnoreCase);
}
