using Serilog.Events;

namespace API.Extensions;

/// <summary>
/// Decides whether an EF Core error line is only the echo of a request the caller
/// gave up on.
///
/// When the browser abandons a request mid-query — a refresh, a navigation, a
/// closed tab — Kestrel cancels RequestAborted, the query's connection is torn
/// down, and EF logs "An error occurred using the connection to database …" at
/// Error, with no exception attached. Nothing failed: GlobalExceptionMiddleware
/// already notes the abandonment at Information. The same happens to work still
/// running when IIS recycles the app pool. Left alone, these lines were most of
/// the System Log's Errors count and hid the real faults among them.
///
/// Only EF's lines are dropped, and only while the request's own RequestAborted
/// is cancelled or the host is stopping. A connection error on a live request or
/// in a running background job is still an Error — and the exception that
/// follows it is still logged by whoever catches it.
/// </summary>
public static class AbandonedRequestDatabaseNoise
{
    private const string EfCorePrefix = "Microsoft.EntityFrameworkCore.";

    public static bool IsNoise(LogEvent logEvent, HttpContext? httpContext, bool applicationStopping)
    {
        if (logEvent.Level < LogEventLevel.Error) return false;

        if (!logEvent.Properties.TryGetValue("SourceContext", out var source)
            || source is not ScalarValue { Value: string sourceContext }
            || !sourceContext.StartsWith(EfCorePrefix, StringComparison.Ordinal))
        {
            return false;
        }

        return applicationStopping || httpContext?.RequestAborted.IsCancellationRequested == true;
    }
}
