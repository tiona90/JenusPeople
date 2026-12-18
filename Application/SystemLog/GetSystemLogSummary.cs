using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Application.Core;
using MediatR;

namespace Application.SystemLog;

/// <summary>
/// How the API has behaved today, read from the same log file the System Log page reads:
/// requests, failures, response times and the slowest endpoints. For the System
/// Administrator's dashboard, which otherwise knows nothing about the running system.
///
/// - **Only API requests count.** The SignalR connection (a request that lasts as long as
///   the tab is open), the health probes and the log viewer's own polling are left out;
///   they would drown out every figure and the slowest list would read "/hubs".
/// - **Paths are grouped by shape.** <c>/api/timesheets/41</c> and <c>/api/timesheets/42</c> are
///   one endpoint, <c>/api/timesheets/{id}</c>, so the slowest list names routes, not rows.
/// - **Today's file, else the newest.** A host that has been quiet since midnight still
///   shows its last day, with the date, rather than a page of zeros.
/// </summary>
public static partial class GetSystemLogSummary
{
    public const int SlowestEndpoints = 5;
    public const int RecentErrors = 5;

    // A request line carries all four; nothing else in the file has "Elapsed".
    private static readonly string[] Ignored = ["/hubs", "/health", "/api/systemlog", "/api/systemerrors"];

    public class Query : IRequest<Result<SummaryDto>>
    {
        public string LogDirectory { get; set; } = string.Empty;
    }

    public class EndpointDto
    {
        public string Endpoint { get; set; } = string.Empty;
        public int Requests { get; set; }
        public double AverageMs { get; set; }
        public double MaxMs { get; set; }
    }

    public class SummaryDto
    {
        /// <summary>The day summarised; null when the server has written no log file.</summary>
        public DateOnly? Date { get; set; }
        public int Requests { get; set; }
        /// <summary>Responses with a 5xx status.</summary>
        public int ServerErrors { get; set; }
        /// <summary>Responses with a 4xx status.</summary>
        public int ClientErrors { get; set; }
        public double AverageMs { get; set; }
        public double P95Ms { get; set; }
        /// <summary>Every line of the day, for the share that is Information, Warning or Error.</summary>
        public int TotalLines { get; set; }
        /// <summary>Log lines at Error or Fatal, requests or not (a failed reminder is one).</summary>
        public int ErrorCount { get; set; }
        public int WarningCount { get; set; }
        public List<EndpointDto> Slowest { get; set; } = [];
        /// <summary>The newest error lines, newest first.</summary>
        public List<GetSystemLog.LogEntryDto> RecentErrors { get; set; } = [];
    }

    private sealed record Sample(string Endpoint, int Status, double Ms);

    public class Handler : IRequestHandler<Query, Result<SummaryDto>>
    {
        public async Task<Result<SummaryDto>> Handle(Query request, CancellationToken cancellationToken)
        {
            var summary = new SummaryDto();
            var dates = GetSystemLog.AvailableDates(request.LogDirectory);
            if (dates.Count == 0) return Result<SummaryDto>.Success(summary);

            var today = DateOnly.FromDateTime(DateTime.Now);
            var date = dates.Contains(today) ? today : dates[0];
            summary.Date = date;

            var path = Path.Combine(request.LogDirectory, $"{GetSystemLog.FilePrefix}{date:yyyyMMdd}{GetSystemLog.FileExtension}");
            var samples = new List<Sample>();
            var errors = new Queue<GetSystemLog.LogEntryDto>(RecentErrors);

            await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var reader = new StreamReader(stream, Encoding.UTF8);
            while (await reader.ReadLineAsync(cancellationToken) is { } line)
            {
                summary.TotalLines++;

                // Cheap tests first: most lines are neither, and parsing each is the cost.
                if (line.Contains("\"@l\":\"Error\"") || line.Contains("\"@l\":\"Fatal\""))
                {
                    summary.ErrorCount++;
                    if (GetSystemLog.Parse(line) is { } entry)
                    {
                        if (errors.Count == RecentErrors) errors.Dequeue();
                        errors.Enqueue(entry);
                    }
                }
                else if (line.Contains("\"@l\":\"Warning\""))
                {
                    summary.WarningCount++;
                }

                if (line.Contains("\"Elapsed\"") && TryReadRequest(line) is { } sample)
                    samples.Add(sample);
            }

            summary.RecentErrors = [.. errors.Reverse()];
            summary.Requests = samples.Count;
            summary.ServerErrors = samples.Count(s => s.Status >= 500);
            summary.ClientErrors = samples.Count(s => s.Status is >= 400 and < 500);

            if (samples.Count > 0)
            {
                var times = samples.Select(s => s.Ms).Order().ToList();
                summary.AverageMs = Math.Round(times.Average(), 1);
                summary.P95Ms = Math.Round(times[Math.Max(0, (int)Math.Ceiling(times.Count * 0.95) - 1)], 1);
                summary.Slowest = [.. samples
                    .GroupBy(s => s.Endpoint)
                    .Select(g => new EndpointDto
                    {
                        Endpoint = g.Key,
                        Requests = g.Count(),
                        AverageMs = Math.Round(g.Average(s => s.Ms), 1),
                        MaxMs = Math.Round(g.Max(s => s.Ms), 1),
                    })
                    .OrderByDescending(e => e.AverageMs)
                    .Take(SlowestEndpoints)];
            }

            return Result<SummaryDto>.Success(summary);
        }
    }

    private static Sample? TryReadRequest(string line)
    {
        try
        {
            using var doc = JsonDocument.Parse(line);
            var root = doc.RootElement;
            if (!root.TryGetProperty("RequestPath", out var p) || p.ValueKind != JsonValueKind.String) return null;
            if (!root.TryGetProperty("RequestMethod", out var m) || m.ValueKind != JsonValueKind.String) return null;
            if (!root.TryGetProperty("StatusCode", out var s) || !s.TryGetInt32(out var status)) return null;
            if (!root.TryGetProperty("Elapsed", out var e) || !e.TryGetDouble(out var ms)) return null;

            var requestPath = p.GetString() ?? string.Empty;
            if (Ignored.Any(i => requestPath.StartsWith(i, StringComparison.OrdinalIgnoreCase))) return null;
            return new Sample($"{m.GetString()} {Shape(requestPath)}", status, ms);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>Replaces a numeric, GUID or long hex segment with <c>{id}</c>.</summary>
    internal static string Shape(string path) =>
        string.Join('/', path.Split('/').Select(segment => IdSegment().IsMatch(segment) ? "{id}" : segment));

    [GeneratedRegex(@"^(\d+|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[0-9a-fA-F]{32})$")]
    private static partial Regex IdSegment();
}
