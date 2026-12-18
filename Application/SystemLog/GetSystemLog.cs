using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Application.Core;
using MediatR;

namespace Application.SystemLog;

/// <summary>
/// One day of the server's own log (<c>Logs/worktrack-yyyyMMdd.jsonl</c>, Serilog's compact
/// JSON), newest line first, for the System Administrator's live log page.
///
/// Three things about it are deliberate:
///
/// - **It reads the files, not a table.** The files already hold everything (requests,
///   warnings, framework noise, errors) and are what the correlation id on a System Error
///   points at. Nothing new is stored.
/// - **The date is parsed, never concatenated.** The caller names a day, not a path, so
///   there is no way to ask for another file.
/// - **A line that does not parse is skipped.** The file is shared with the running API,
///   so the last line can be half-written when it is read.
/// </summary>
public static partial class GetSystemLog
{
    public const int DefaultTake = 200;
    public const int MaxTake = 1000;
    public const string FilePrefix = "worktrack-";
    public const string FileExtension = ".jsonl";

    // Serilog's level names, least to most severe. A line with no "@l" is Information.
    private static readonly string[] Levels = ["Verbose", "Debug", "Information", "Warning", "Error", "Fatal"];

    public class Query : IRequest<Result<LogPageDto>>
    {
        /// <summary>The folder holding the log files; set by the controller from the content root.</summary>
        public string LogDirectory { get; set; } = string.Empty;

        /// <summary>The day, as the file name names it. Null: today's file, else the newest there is.</summary>
        public DateOnly? Date { get; set; }

        /// <summary>The least severe level to include. Default Information.</summary>
        public string? MinLevel { get; set; }

        public string? Search { get; set; }

        public int Take { get; set; } = DefaultTake;
    }

    public class LogEntryDto
    {
        public DateTime TimestampUtc { get; set; }
        public string Level { get; set; } = "Information";
        public string Message { get; set; } = string.Empty;
        public string? SourceContext { get; set; }
        public string? CorrelationId { get; set; }
        public string? RequestPath { get; set; }
        public string? Exception { get; set; }
    }

    public class LogPageDto
    {
        /// <summary>The day shown, or null when there are no log files at all.</summary>
        public DateOnly? Date { get; set; }

        /// <summary>Every day with a file, newest first.</summary>
        public List<DateOnly> AvailableDates { get; set; } = [];

        public List<LogEntryDto> Entries { get; set; } = [];

        /// <summary>Every line of the day, whatever the filters — the figures the page's tiles show.</summary>
        public int TotalLines { get; set; }

        public int WarningCount { get; set; }

        /// <summary>Lines at Error or Fatal.</summary>
        public int ErrorCount { get; set; }

        /// <summary>The newest Error or Fatal line of the day, or null.</summary>
        public LogEntryDto? LastError { get; set; }

        /// <summary>How many lines matched the filters; <see cref="Entries"/> holds the newest <c>Take</c> of them.</summary>
        public int Matched { get; set; }
    }

    public class Handler : IRequestHandler<Query, Result<LogPageDto>>
    {
        public async Task<Result<LogPageDto>> Handle(Query request, CancellationToken cancellationToken)
        {
            var minLevel = LevelRank(request.MinLevel);
            if (minLevel < 0)
                return Result<LogPageDto>.Failure("Unknown log level.");

            var page = new LogPageDto { AvailableDates = AvailableDates(request.LogDirectory) };
            var date = request.Date
                ?? (page.AvailableDates.Contains(DateOnly.FromDateTime(DateTime.Now))
                    ? DateOnly.FromDateTime(DateTime.Now)
                    : page.AvailableDates.FirstOrDefault());
            if (page.AvailableDates.Count == 0 || !page.AvailableDates.Contains(date))
                return Result<LogPageDto>.Success(page);

            page.Date = date;
            var take = Math.Clamp(request.Take, 1, MaxTake);
            var search = request.Search?.Trim();
            var newest = new Queue<LogEntryDto>(take);

            var path = Path.Combine(request.LogDirectory, $"{FilePrefix}{date:yyyyMMdd}{FileExtension}");
            // The running API holds the file open for writing; share it.
            await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var reader = new StreamReader(stream, Encoding.UTF8);

            while (await reader.ReadLineAsync(cancellationToken) is { } line)
            {
                var entry = Parse(line);
                if (entry is null) continue;

                // The tiles count the whole day, so tally before any filter.
                page.TotalLines++;
                var rank = LevelRank(entry.Level);
                if (rank == WarningRank) page.WarningCount++;
                else if (rank > WarningRank)
                {
                    page.ErrorCount++;
                    page.LastError = entry;
                }

                if (rank < minLevel) continue;
                if (!string.IsNullOrEmpty(search) && !Contains(entry, search)) continue;

                page.Matched++;
                if (newest.Count == take) newest.Dequeue();
                newest.Enqueue(entry);
            }

            page.Entries = [.. newest.Reverse()];
            return Result<LogPageDto>.Success(page);
        }
    }

    private const int WarningRank = 3;

    private static int LevelRank(string? level) =>
        string.IsNullOrWhiteSpace(level) ? 2 : Array.FindIndex(Levels, l => l.Equals(level.Trim(), StringComparison.OrdinalIgnoreCase));

    private static bool Contains(LogEntryDto e, string search) =>
        new[] { e.Message, e.SourceContext, e.CorrelationId, e.RequestPath, e.Exception }
            .Any(f => f is not null && f.Contains(search, StringComparison.OrdinalIgnoreCase));

    internal static List<DateOnly> AvailableDates(string directory)
    {
        if (!Directory.Exists(directory)) return [];

        var dates = new List<DateOnly>();
        foreach (var file in Directory.EnumerateFiles(directory, $"{FilePrefix}*{FileExtension}"))
        {
            var stamp = Path.GetFileNameWithoutExtension(file)[FilePrefix.Length..];
            if (DateOnly.TryParseExact(stamp, "yyyyMMdd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d))
                dates.Add(d);
        }
        return [.. dates.OrderByDescending(d => d)];
    }

    internal static LogEntryDto? Parse(string line)
    {
        if (string.IsNullOrWhiteSpace(line)) return null;
        try
        {
            using var doc = JsonDocument.Parse(line);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("@t", out var t)) return null;

            var props = root.EnumerateObject().ToDictionary(p => p.Name, p => p.Value);
            var renderings = props.TryGetValue("@r", out var r) && r.ValueKind == JsonValueKind.Array
                ? r.EnumerateArray().Select(x => x.GetString() ?? string.Empty).ToList()
                : [];

            return new LogEntryDto
            {
                TimestampUtc = t.GetDateTime().ToUniversalTime(),
                Level = props.TryGetValue("@l", out var l) ? l.GetString() ?? "Information" : "Information",
                Message = props.TryGetValue("@m", out var m)
                    ? m.GetString() ?? string.Empty
                    : Render(props.TryGetValue("@mt", out var mt) ? mt.GetString() ?? string.Empty : string.Empty, props, renderings),
                SourceContext = Text(props, "SourceContext"),
                CorrelationId = Text(props, "CorrelationId"),
                RequestPath = Text(props, "RequestPath"),
                Exception = props.TryGetValue("@x", out var x) ? x.GetString() : null,
            };
        }
        catch (JsonException)
        {
            return null;
        }
        catch (FormatException)
        {
            return null;
        }
    }

    private static string? Text(Dictionary<string, JsonElement> props, string name) =>
        props.TryGetValue(name, out var v) ? Scalar(v) : null;

    private static string Scalar(JsonElement v) => v.ValueKind switch
    {
        JsonValueKind.String => v.GetString() ?? string.Empty,
        JsonValueKind.Null => "null",
        _ => v.GetRawText(),
    };

    /// <summary>
    /// Fills a message template from the line's properties. A token with a format
    /// (<c>{Elapsed:0.0}</c>) is taken from "@r", which Serilog writes in the order those
    /// tokens appear, since the raw property is the unformatted number.
    /// </summary>
    private static string Render(string template, Dictionary<string, JsonElement> props, List<string> renderings)
    {
        var next = 0;
        return TokenPattern().Replace(template, match =>
        {
            if (match.Groups["format"].Success)
                return next < renderings.Count ? renderings[next++] : match.Value;
            return props.TryGetValue(match.Groups["name"].Value, out var v) ? Scalar(v) : match.Value;
        });
    }

    [GeneratedRegex(@"\{(?<name>[A-Za-z0-9_@$]+)(?<format>:[^}]*)?\}")]
    private static partial Regex TokenPattern();
}
