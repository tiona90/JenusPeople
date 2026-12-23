using System.Text.Json;
using Microsoft.Extensions.Options;

namespace Infrastructure.Services.Teams;

/// <summary>
/// The bot's own access token for the connector API (client credentials against
/// the company tenant, scope <c>https://api.botframework.com/.default</c>), cached
/// until five minutes before it expires. A singleton, so every request shares it.
/// </summary>
public sealed class TeamsTokenProvider(IHttpClientFactory httpClientFactory, IOptions<TeamsOptions> options)
{
    public const string HttpClientName = "teams-token";
    private const string Scope = "https://api.botframework.com/.default";

    private readonly SemaphoreSlim _gate = new(1, 1);
    private string? _token;
    private DateTime _expiresAtUtc;

    public async Task<string> GetTokenAsync(CancellationToken ct)
    {
        if (_token is not null && DateTime.UtcNow < _expiresAtUtc) return _token;

        await _gate.WaitAsync(ct);
        try
        {
            if (_token is not null && DateTime.UtcNow < _expiresAtUtc) return _token;

            var o = options.Value;
            var http = httpClientFactory.CreateClient(HttpClientName);
            using var response = await http.PostAsync(
                $"https://login.microsoftonline.com/{Uri.EscapeDataString(o.TenantId!.Trim())}/oauth2/v2.0/token",
                new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["grant_type"] = "client_credentials",
                    ["client_id"] = o.AppId!.Trim(),
                    ["client_secret"] = o.AppPassword!,
                    ["scope"] = Scope,
                }),
                ct);
            response.EnsureSuccessStatusCode();

            using var doc = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(ct), cancellationToken: ct);
            _token = doc.RootElement.GetProperty("access_token").GetString()
                     ?? throw new InvalidOperationException("The Teams token response carried no access_token.");
            var lifetime = doc.RootElement.TryGetProperty("expires_in", out var e) && e.TryGetInt32(out var seconds) ? seconds : 3600;
            _expiresAtUtc = DateTime.UtcNow.AddSeconds(Math.Max(60, lifetime - 300));
            return _token;
        }
        finally
        {
            _gate.Release();
        }
    }
}
