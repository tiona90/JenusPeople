/** One fault the API could not recover from — the stored twin of the system-error email. */
export interface SystemError {
    id: number
    /** Where it happened: `GET /api/timesheets`, `reminder 'daily-attendance-report'`. */
    source: string
    /** The exception's full type name. */
    exceptionType: string
    message: string
    /** The request's correlation id, which finds the log lines. Null outside a request. */
    correlationId: string | null
    /** First seen (ISO, UTC). */
    occurredAtUtc: string
    /** Last seen; equals occurredAtUtc until a repeat. */
    lastOccurredAtUtc: string
    /** How many times this row was hit, including the first. */
    occurrences: number
}

/** One line of the server's own log (`Logs/worktrack-yyyyMMdd.jsonl`), message already filled in. */
export interface LogEntry {
    timestampUtc: string
    /** Serilog level name: Verbose, Debug, Information, Warning, Error or Fatal. */
    level: string
    message: string
    sourceContext: string | null
    correlationId: string | null
    requestPath: string | null
    exception: string | null
}

/** One day of the server log, newest line first. */
export interface LogPage {
    /** The day shown (`yyyy-MM-dd`); null when the server has no log files. */
    date: string | null
    /** Every day with a file, newest first. */
    availableDates: string[]
    entries: LogEntry[]
    /** Every line of the day, whatever the filters. */
    totalLines: number
    warningCount: number
    /** Lines at Error or Fatal. */
    errorCount: number
    /** The newest Error or Fatal line of the day. */
    lastError: LogEntry | null
    /** How many lines matched the filters; `entries` holds the newest of them. */
    matched: number
}

/** One route's response times today; ids in the path are folded into `{id}`. */
export interface LogEndpointSummary {
    endpoint: string
    requests: number
    averageMs: number
    maxMs: number
}

/** How the API behaved today, for the System Administrator's dashboard. */
export interface LogSummary {
    /** The day summarised (`yyyy-MM-dd`); null when the server has written no log file. */
    date: string | null
    requests: number
    /** Responses with a 5xx status. */
    serverErrors: number
    /** Responses with a 4xx status. */
    clientErrors: number
    averageMs: number
    p95Ms: number
    /** Every line of the day. */
    totalLines: number
    errorCount: number
    warningCount: number
    slowest: LogEndpointSummary[]
    /** The newest error lines, newest first. */
    recentErrors: LogEntry[]
}
