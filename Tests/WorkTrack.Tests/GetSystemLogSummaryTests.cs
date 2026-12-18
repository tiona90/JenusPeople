using Application.SystemLog;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>The dashboard's health figures: API requests only, grouped by route shape, with the errors named.</summary>
public class GetSystemLogSummaryTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "wt-sum-" + Guid.NewGuid().ToString("N"));

    public GetSystemLogSummaryTests() => Directory.CreateDirectory(_dir);

    public void Dispose() => Directory.Delete(_dir, true);

    private static string Req(string method, string path, int status, double ms, string level = "") =>
        "{\"@t\":\"2026-12-18T08:00:00.0000000Z\",\"@mt\":\"{RequestMethod} {RequestPath}\"," + level +
        $"\"RequestMethod\":\"{method}\",\"RequestPath\":\"{path}\",\"StatusCode\":{status},\"Elapsed\":{ms}}}";

    private async Task<GetSystemLogSummary.SummaryDto> Run(params string[] lines)
    {
        File.WriteAllLines(Path.Combine(_dir, "worktrack-20261218.jsonl"), lines);
        var result = await new GetSystemLogSummary.Handler().Handle(new GetSystemLogSummary.Query { LogDirectory = _dir }, CancellationToken.None);
        return result.Value!;
    }

    [Fact]
    public async Task Counts_api_requests_and_leaves_out_the_noise()
    {
        var s = await Run(
            Req("GET", "/api/a", 200, 10),
            Req("GET", "/api/a", 200, 30),
            Req("POST", "/api/b", 500, 100, "\"@l\":\"Error\","),
            Req("GET", "/api/c", 404, 5, "\"@l\":\"Warning\","),
            Req("GET", "/hubs/notifications", 101, 98000),
            Req("GET", "/health", 200, 1),
            Req("GET", "/api/systemlog", 200, 40));

        Assert.Equal(7, s.TotalLines);
        Assert.Equal(4, s.Requests);
        Assert.Equal(1, s.ServerErrors);
        Assert.Equal(1, s.ClientErrors);
        Assert.Equal(1, s.ErrorCount);
        Assert.Equal(1, s.WarningCount);
        Assert.Equal(36.2, s.AverageMs, 1);
        Assert.Equal(100, s.P95Ms);
    }

    [Fact]
    public async Task Groups_routes_by_shape_and_lists_the_slowest_first()
    {
        var s = await Run(
            Req("GET", "/api/timesheets/41", 200, 100),
            Req("GET", "/api/timesheets/42", 200, 300),
            Req("GET", "/api/leaves", 200, 50));

        Assert.Equal("GET /api/timesheets/{id}", s.Slowest[0].Endpoint);
        Assert.Equal(2, s.Slowest[0].Requests);
        Assert.Equal(200, s.Slowest[0].AverageMs);
        Assert.Equal(300, s.Slowest[0].MaxMs);
        Assert.Equal("GET /api/leaves", s.Slowest[1].Endpoint);
    }

    [Fact]
    public async Task Names_the_recent_errors_newest_first_and_handles_no_files()
    {
        var s = await Run(
            "{\"@t\":\"2026-12-18T08:00:00Z\",\"@mt\":\"first\",\"@l\":\"Error\"}",
            "{\"@t\":\"2026-12-18T09:00:00Z\",\"@mt\":\"second\",\"@l\":\"Error\"}");
        Assert.Equal(["second", "first"], s.RecentErrors.Select(e => e.Message));

        var empty = Directory.CreateDirectory(Path.Combine(_dir, "none")).FullName;
        var none = (await new GetSystemLogSummary.Handler().Handle(new GetSystemLogSummary.Query { LogDirectory = empty }, CancellationToken.None)).Value!;
        Assert.Null(none.Date);
        Assert.Equal(0, none.Requests);
    }
}
