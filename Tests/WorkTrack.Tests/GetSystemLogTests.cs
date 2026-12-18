using Application.SystemLog;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>The live log reads the day's Serilog file: newest first, filtered, and never outside the log folder.</summary>
public class GetSystemLogTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "wt-log-" + Guid.NewGuid().ToString("N"));

    public GetSystemLogTests() => Directory.CreateDirectory(_dir);

    public void Dispose() => Directory.Delete(_dir, true);

    private const string Request =
        """{"@t":"2026-12-18T08:00:00.0000000Z","@mt":"{RequestMethod} {RequestPath} responded {StatusCode} in {Elapsed:0.0} ms","@r":["6.8"],"CorrelationId":"c1","RequestMethod":"GET","RequestPath":"/api/x","StatusCode":200,"Elapsed":6.83,"SourceContext":"Serilog.AspNetCore.RequestLoggingMiddleware"}""";
    private const string Warn =
        """{"@t":"2026-12-18T08:00:01.0000000Z","@mt":"{RequestMethod} {RequestPath} responded {StatusCode} in {Elapsed:0.0} ms","@r":["2.0"],"@l":"Warning","CorrelationId":"c2","RequestMethod":"GET","RequestPath":"/api/y","StatusCode":404,"Elapsed":2.0}""";
    private const string Boom =
        """{"@t":"2026-12-18T08:00:02.0000000Z","@mt":"Failed in {Source}","@l":"Error","@x":"System.Exception: boom","Source":"reminder","CorrelationId":"c3"}""";

    private void Write(string yyyymmdd, params string[] lines) =>
        File.WriteAllLines(Path.Combine(_dir, $"worktrack-{yyyymmdd}.jsonl"), lines);

    private Task<Application.Core.Result<GetSystemLog.LogPageDto>> Run(GetSystemLog.Query q)
    {
        q.LogDirectory = _dir;
        return new GetSystemLog.Handler().Handle(q, CancellationToken.None);
    }

    [Fact]
    public async Task Lists_newest_first_and_renders_the_message()
    {
        Write("20261218", Request, Warn, Boom, "{not json", "");
        var page = (await Run(new GetSystemLog.Query { Date = new DateOnly(2026, 12, 18) })).Value!;

        Assert.Equal(3, page.Matched);
        Assert.Equal(["Error", "Warning", "Information"], page.Entries.Select(e => e.Level));
        Assert.Equal("GET /api/x responded 200 in 6.8 ms", page.Entries[2].Message);
        Assert.Equal("Failed in reminder", page.Entries[0].Message);
        Assert.Equal("System.Exception: boom", page.Entries[0].Exception);
    }

    [Fact]
    public async Task Filters_by_minimum_level_and_search()
    {
        Write("20261218", Request, Warn, Boom);
        var date = new DateOnly(2026, 12, 18);

        var warnings = (await Run(new GetSystemLog.Query { Date = date, MinLevel = "Warning" })).Value!;
        Assert.Equal(2, warnings.Matched);

        var found = (await Run(new GetSystemLog.Query { Date = date, Search = "C3" })).Value!;
        Assert.Equal("reminder", Assert.Single(found.Entries).Message[10..]);
    }

    [Fact]
    public async Task Counts_the_whole_day_whatever_the_filters()
    {
        Write("20261218", Request, Warn, Boom);
        var page = (await Run(new GetSystemLog.Query { Date = new DateOnly(2026, 12, 18), MinLevel = "Error", Search = "reminder" })).Value!;

        Assert.Equal(1, page.Matched);
        Assert.Equal(3, page.TotalLines);
        Assert.Equal(1, page.WarningCount);
        Assert.Equal(1, page.ErrorCount);
        Assert.Equal("Failed in reminder", page.LastError!.Message);
    }

    [Fact]
    public async Task Take_keeps_the_newest_and_reports_how_many_matched()
    {
        Write("20261218", Request, Warn, Boom);
        var page = (await Run(new GetSystemLog.Query { Date = new DateOnly(2026, 12, 18), Take = 1 })).Value!;
        Assert.Equal(3, page.Matched);
        Assert.Equal("Error", Assert.Single(page.Entries).Level);
    }

    [Fact]
    public async Task Defaults_to_the_newest_file_and_lists_the_days()
    {
        Write("20261201", Request);
        Write("20261210", Warn);
        var page = (await Run(new GetSystemLog.Query())).Value!;
        Assert.Equal(new DateOnly(2026, 12, 10), page.Date);
        Assert.Equal([new DateOnly(2026, 12, 10), new DateOnly(2026, 12, 1)], page.AvailableDates);
    }

    [Fact]
    public async Task A_day_with_no_file_and_an_unknown_level_are_handled()
    {
        Write("20261218", Request);
        var none = (await Run(new GetSystemLog.Query { Date = new DateOnly(2020, 1, 1) })).Value!;
        Assert.Null(none.Date);
        Assert.Empty(none.Entries);

        var bad = await Run(new GetSystemLog.Query { MinLevel = "Loud" });
        Assert.False(bad.IsSuccess);
    }
}
