using System.Security.Claims;
using System.Threading.RateLimiting;

namespace API.Extensions;

/// <summary>
/// The "assistant" rate-limit policy: 20 asks per minute per signed-in user. It must run
/// after authentication (see Program.cs) or every caller would still be anonymous here and
/// the policy would quietly partition by IP.
/// </summary>
public static class AssistantRateLimit
{
    public const string PolicyName = "assistant";
    public const int PermitLimit = 20;

    public static string PartitionKey(HttpContext context) =>
        context.User.FindFirstValue(ClaimTypes.NameIdentifier) is { Length: > 0 } id
            ? $"user:{id}"
            : $"ip:{context.Connection.RemoteIpAddress?.ToString() ?? "unknown"}";

    public static RateLimitPartition<string> GetPartition(HttpContext context) =>
        RateLimitPartition.GetFixedWindowLimiter(PartitionKey(context), _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = PermitLimit,
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0,
            AutoReplenishment = true,
        });
}
