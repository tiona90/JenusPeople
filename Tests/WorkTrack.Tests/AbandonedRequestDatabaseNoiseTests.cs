using API.Extensions;
using Microsoft.AspNetCore.Http;
using Serilog.Events;
using Serilog.Parsing;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>
/// When a browser abandons a request mid-query, EF logs the cancelled connection
/// as "An error occurred using the connection to database …" at Error. Nothing
/// failed — GlobalExceptionMiddleware already records the abandonment at
/// Information — but the line filled the System Log's Errors count (31 on the
/// day it was looked into, every one an abandoned request or a restart) and
/// buried real faults. The filter drops EF's error lines only while the request
/// they belong to has been aborted, or while the host is shutting down; any other
/// connection error is still an Error.
/// </summary>
public class AbandonedRequestDatabaseNoiseTests
{
    private const string EfConnection = "Microsoft.EntityFrameworkCore.Database.Connection";

    private static LogEvent Event(LogEventLevel level, string sourceContext) =>
        new(
            DateTimeOffset.UtcNow,
            level,
            exception: null,
            new MessageTemplateParser().Parse("An error occurred using the connection to database '{database}'"),
            [new LogEventProperty("SourceContext", new ScalarValue(sourceContext))]);

    private static HttpContext AbortedRequest()
    {
        var context = new DefaultHttpContext();
        var cts = new CancellationTokenSource();
        cts.Cancel();
        context.RequestAborted = cts.Token;
        return context;
    }

    [Fact]
    public void Ef_connection_error_on_an_abandoned_request_is_dropped()
    {
        Assert.True(AbandonedRequestDatabaseNoise.IsNoise(
            Event(LogEventLevel.Error, EfConnection), AbortedRequest(), applicationStopping: false));
    }

    [Fact]
    public void Ef_connection_error_while_the_host_stops_is_dropped()
    {
        Assert.True(AbandonedRequestDatabaseNoise.IsNoise(
            Event(LogEventLevel.Error, EfConnection), httpContext: null, applicationStopping: true));
    }

    [Fact]
    public void Ef_connection_error_on_a_live_request_is_kept()
    {
        Assert.False(AbandonedRequestDatabaseNoise.IsNoise(
            Event(LogEventLevel.Error, EfConnection), new DefaultHttpContext(), applicationStopping: false));
    }

    [Fact]
    public void Ef_connection_error_outside_any_request_is_kept()
    {
        // A background job failing to reach SQL Server while the host is running.
        Assert.False(AbandonedRequestDatabaseNoise.IsNoise(
            Event(LogEventLevel.Error, EfConnection), httpContext: null, applicationStopping: false));
    }

    [Fact]
    public void Non_ef_error_on_an_abandoned_request_is_kept()
    {
        Assert.False(AbandonedRequestDatabaseNoise.IsNoise(
            Event(LogEventLevel.Error, "Infrastructure.Services.Email.EmailService"), AbortedRequest(), applicationStopping: false));
    }

    [Fact]
    public void The_abandonment_note_itself_is_kept()
    {
        Assert.False(AbandonedRequestDatabaseNoise.IsNoise(
            Event(LogEventLevel.Information, EfConnection), AbortedRequest(), applicationStopping: false));
    }
}
