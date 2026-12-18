import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import Box from '@mui/material/Box'
import CircularProgress from '@mui/material/CircularProgress'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import SearchRoundedIcon from '@mui/icons-material/SearchRounded'
import ArticleRoundedIcon from '@mui/icons-material/ArticleRounded'
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded'
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded'
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded'
import ScheduleRoundedIcon from '@mui/icons-material/ScheduleRounded'
import { getSystemLog } from '../../lib/api'
import { SelectFilter } from '../ui/CardKit'
import { StatCard, StatGrid } from '../ui'
import type { LogEntry } from '../../lib/types'

/**
 * The System Log: the server's own log, one day at a time — what
 * `Logs/worktrack-yyyyMMdd.jsonl` holds. Faults are lines at Error level, so the level
 * filter is the error list; the bell links here for them. With **Live** on it re-reads every
 * few seconds, newest line first, so the line a click just wrote is at the top.
 */
// The level that lets every line through; the page opens on it, as the log is read to see what happened.
const EVERYTHING = 'Debug'

const LEVEL_OPTIONS = [
    { value: 'Information', label: 'Information and above' },
    { value: 'Warning', label: 'Warnings and errors' },
    { value: 'Error', label: 'Errors only' },
    { value: EVERYTHING, label: 'Everything' },
]

const LEVEL_COLOR: Record<string, string> = {
    Verbose: 'text.disabled',
    Debug: 'text.disabled',
    Information: 'info.main',
    Warning: 'warning.main',
    Error: 'error.main',
    Fatal: 'error.dark',
}

export const LIVE_REFRESH_MS = 3000
const TAKE = 300

export default function SystemLogPanel() {
    const [live, setLive] = useState(true)
    const [level, setLevel] = useState(EVERYTHING)
    const [date, setDate] = useState('')
    const [searchText, setSearchText] = useState('')
    const [search, setSearch] = useState('')

    // Typing should not hit the server for every key.
    useEffect(() => {
        const timer = setTimeout(() => setSearch(searchText.trim()), 300)
        return () => clearTimeout(timer)
    }, [searchText])

    const { data, isLoading, isError, isFetching } = useQuery({
        queryKey: ['systemLog', date, level, search],
        queryFn: () => getSystemLog({ date: date || undefined, minLevel: level, search: search || undefined, take: TAKE }),
        // Stop polling once a load fails, so a missing endpoint is one error and not one every 3 seconds.
        refetchInterval: (query) => (live && !query.state.error ? LIVE_REFRESH_MS : false),
        placeholderData: (previous) => previous,
    })

    const dates = data?.availableDates ?? []
    const shown = data?.date ?? ''

    return (
        <Stack spacing={2}>
            {/* The day's figures, whatever the filters below: what happened, what went
                wrong, and when it last did. Warnings and Errors double as the level filter. */}
            <StatGrid columns={4}>
                <StatCard
                    icon={<ArticleRoundedIcon />} tone="primary"
                    label="Log lines"
                    value={data ? data.totalLines.toLocaleString() : '—'}
                    sub={shown ? `on ${shown}` : 'no log file yet'}
                    onClick={() => setLevel(EVERYTHING)}
                    active={level === EVERYTHING}
                />
                <StatCard
                    icon={<WarningAmberRoundedIcon />} tone={data && data.warningCount > 0 ? 'warning' : 'neutral'}
                    label="Warnings"
                    value={data ? data.warningCount.toLocaleString() : '—'}
                    sub="rejected requests and other warnings"
                    onClick={() => setLevel('Warning')}
                    active={level === 'Warning'}
                />
                <StatCard
                    icon={data && data.errorCount === 0 ? <CheckCircleRoundedIcon /> : <ErrorOutlineRoundedIcon />}
                    tone={data && data.errorCount > 0 ? 'error' : 'success'}
                    label="Errors"
                    value={data ? data.errorCount.toLocaleString() : '—'}
                    sub={data && data.errorCount === 0 ? 'nothing failed' : 'failed requests and jobs'}
                    onClick={() => setLevel('Error')}
                    active={level === 'Error'}
                />
                <StatCard
                    icon={<ScheduleRoundedIcon />} tone="neutral"
                    label="Last error"
                    value={data?.lastError ? formatLogTime(data.lastError.timestampUtc) : 'None'}
                    sub={data?.lastError ? truncate(data.lastError.message, 46) : 'no errors on this day'}
                />
            </StatGrid>

            <Box sx={{
                bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '10px',
                p: '10px 12px', display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center',
            }}>
                <Box sx={{ flex: 1, minWidth: 200, maxWidth: 360, position: 'relative' }}>
                    <SearchRoundedIcon sx={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', fontSize: 17, color: 'text.disabled', pointerEvents: 'none' }} />
                    <Box
                        component="input"
                        type="search"
                        aria-label="Search the log"
                        placeholder="Search message, path or correlation ID…"
                        value={searchText}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchText(e.target.value)}
                        sx={{
                            width: '100%', p: '7px 10px 7px 32px', fontSize: 13, fontFamily: 'inherit',
                            border: '1px solid', borderColor: 'divider', borderRadius: '6px', outline: 'none',
                            bgcolor: 'background.paper', color: 'text.primary',
                            '&::placeholder': { color: 'text.disabled' },
                            '&:focus': { borderColor: 'primary.main' },
                        }}
                    />
                </Box>
                <SelectFilter value={level} onChange={setLevel} options={LEVEL_OPTIONS} ariaLabel="Log level" />
                <SelectFilter
                    value={date || shown}
                    onChange={setDate}
                    ariaLabel="Log day"
                    disabled={dates.length === 0}
                    options={dates.length === 0 ? [{ value: '', label: 'No log files' }] : dates.map((d) => ({ value: d, label: d }))}
                />
                <Box component="label" sx={{ ml: 'auto', display: 'flex', alignItems: 'center', gap: 0.75, fontSize: 13, cursor: 'pointer', userSelect: 'none' }}>
                    <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} aria-label="Live" />
                    Live
                    {live && isFetching && <CircularProgress size={12} />}
                </Box>
            </Box>

            {isLoading && (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, color: 'text.secondary', fontSize: 13 }}>
                    <CircularProgress size={16} /> Loading the log...
                </Box>
            )}
            {isError && <Typography sx={{ fontSize: 13, color: 'error.main' }}>Could not load the log.</Typography>}

            {data && dates.length === 0 && (
                <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>The server has not written a log file yet.</Typography>
            )}
            {data && dates.length > 0 && data.entries.length === 0 && (
                <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No log lines match.</Typography>
            )}

            {data && data.entries.length > 0 && (
                <>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                        {data.matched > data.entries.length
                            ? `Showing the newest ${data.entries.length} of ${data.matched} lines — narrow the search to see older ones.`
                            : `${data.matched} ${data.matched === 1 ? 'line' : 'lines'}`}
                    </Typography>
                    <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '10px', overflow: 'hidden' }}>
                        {data.entries.map((entry, i) => (
                            <LogRow key={`${entry.timestampUtc}-${i}`} entry={entry} />
                        ))}
                    </Box>
                </>
            )}
        </Stack>
    )
}

function formatLogTime(utc: string) {
    return new Date(utc.endsWith('Z') ? utc : `${utc}Z`).toLocaleTimeString([], { hour12: false })
}

function truncate(text: string, max: number) {
    return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function LogRow({ entry }: { entry: LogEntry }) {
    const [open, setOpen] = useState(false)
    const expandable = !!(entry.exception || entry.correlationId || entry.sourceContext)
    return (
        <Box data-testid="log-row" sx={{ borderBottom: '1px solid', borderColor: 'divider', '&:last-child': { borderBottom: 'none' } }}>
            <Box
                onClick={() => expandable && setOpen((o) => !o)}
                sx={{ display: 'flex', gap: 1.5, px: 1.75, py: 0.75, alignItems: 'baseline', cursor: expandable ? 'pointer' : 'default', '&:hover': { bgcolor: 'action.hover' } }}
            >
                <Box component="span" sx={{ fontFamily: 'monospace', fontSize: 12, color: 'text.secondary', flexShrink: 0 }}>
                    {formatLogTime(entry.timestampUtc)}
                </Box>
                <Box component="span" sx={{ fontSize: 11, fontWeight: 700, width: 74, flexShrink: 0, color: LEVEL_COLOR[entry.level] ?? 'text.secondary' }}>
                    {entry.level.toUpperCase()}
                </Box>
                <Box component="span" sx={{ fontFamily: 'monospace', fontSize: 12, color: 'text.primary', wordBreak: 'break-word', minWidth: 0 }}>
                    {entry.message}
                </Box>
            </Box>
            {open && (
                <Box sx={{ px: 1.75, pb: 1, pl: { xs: 1.75, md: '118px' }, fontSize: 12, color: 'text.secondary' }}>
                    {entry.sourceContext && <Box>Source: {entry.sourceContext}</Box>}
                    {entry.correlationId && <Box>Correlation ID: <Box component="code" sx={{ fontFamily: 'monospace' }}>{entry.correlationId}</Box></Box>}
                    {entry.exception && (
                        <Box component="pre" sx={{ m: 0, mt: 0.5, fontFamily: 'monospace', fontSize: 11, whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: 'error.main' }}>
                            {entry.exception}
                        </Box>
                    )}
                </Box>
            )}
        </Box>
    )
}
