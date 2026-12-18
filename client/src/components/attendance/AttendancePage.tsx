import { useMemo } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import MenuItem from '@mui/material/MenuItem'
import Paper from '@mui/material/Paper'
import Select from '@mui/material/Select'
import Stack from '@mui/material/Stack'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import Typography from '@mui/material/Typography'
import { getAppSettings, getAttendanceHistory, getHolidays } from '../../lib/api'
import type { SxProps, Theme } from '@mui/material/styles'
import { describeBreakPolicy, describeBreakVariance } from '../../lib/break-policy'
import { describeShortDay } from '../../lib/daily-hours'
import {
    formatElapsed,
    formatTime,
    useAttendanceActions,
    useAttendanceToday,
    useLiveElapsedMinutes,
} from '../../lib/hooks/useAttendance'
import type { AttendanceEvent, AttendanceEventType, AttendanceHistoryDay } from '../../lib/types'
import { softBg, type SxColor } from '../../lib/theme-tokens'
import { StatCard, StatGrid } from '../ui'
import VerifiedRoundedIcon from '@mui/icons-material/VerifiedRounded'
import RunningWithErrorsRoundedIcon from '@mui/icons-material/RunningWithErrorsRounded'
import LoginRoundedIcon from '@mui/icons-material/LoginRounded'
import TimerOffRoundedIcon from '@mui/icons-material/TimerOffRounded'

const BLUE = 'primary.main'
const GREEN = 'success.main'
const AMBER = 'warning.main'
const RED = 'error.main'

const TH = {
    py: '10px',
    px: '14px',
    fontSize: 11,
    fontWeight: 600,
    color: 'text.secondary',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.05em',
    bgcolor: 'action.hover',
    borderBottom: '1px solid', borderColor: 'divider',
}

const TD = {
    py: '11px',
    px: '14px',
    fontSize: 13,
    color: 'text.primary',
    borderBottom: '1px solid #F3F4F6',
}

const EVENT_LABEL: Record<AttendanceEventType, string> = {
    'check-in': 'Checked in',
    'check-out': 'Checked out',
    'break-start': 'Started break',
    'break-end': 'Back from break',
    'auto-break-start': 'Went idle',
    'auto-break-end': 'Back from idle',
}

const EVENT_ICON: Record<AttendanceEventType, string> = {
    'check-in': '🟢',
    'check-out': '🔴',
    'break-start': '☕',
    'break-end': '🟢',
    'auto-break-start': '💤',
    'auto-break-end': '🟢',
}

function StatusPill({ kind, children }: { kind: 'in' | 'out' | 'break' | 'late' | 'leave'; children: React.ReactNode }) {
    const styles: Record<string, { bg: SxColor; color: string; dot: string }> = {
        in:    { bg: softBg('success'), color: 'success.dark', dot: GREEN },
        out:   { bg: 'divider', color: 'text.secondary', dot: 'text.disabled' },
        break: { bg: softBg('warning'), color: 'warning.dark', dot: AMBER },
        late:  { bg: softBg('error'), color: 'error.dark', dot: RED },
        leave: { bg: softBg('info'), color: 'info.dark', dot: BLUE },
    }
    const s = styles[kind]
    return (
        <Box component="span" sx={{
            display: 'inline-flex', alignItems: 'center', gap: 0.625,
            px: 1.1, py: '3px',
            borderRadius: 12,
            fontSize: 11, fontWeight: 500,
            bgcolor: s.bg, color: s.color,
        }}>
            <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: s.dot }} />
            {children}
        </Box>
    )
}

function formatHistoryDate(iso: string) {
    return new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
}

/** Calendar-date arithmetic on the first ten characters, never through local midnight. */
function mondayOf(iso: string): string {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
    const dt = new Date(Date.UTC(y, m - 1, d))
    dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7))
    return dt.toISOString().slice(0, 10)
}

function isWeekend(iso: string): boolean {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
    return dow === 0 || dow === 6
}

function fmtHm(minutes: number | null) {
    if (minutes == null) return '—'
    return formatElapsed(minutes)
}

/**
 * "20 min over" in the warning colour, "30 min under" or "on allowance" muted, and
 * nothing at all when the server had nothing to say.
 */
function BreakVerdict({ variance, sx }: { variance: number | null | undefined; sx?: SxProps<Theme> }) {
    const verdict = describeBreakVariance(variance)
    if (!verdict) return null
    const over = (variance ?? 0) > 0
    return (
        <Box component="span" sx={{ fontWeight: over ? 600 : 400, color: over ? 'warning.dark' : 'text.disabled', ...sx }}>
            {verdict}
        </Box>
    )
}

export default function AttendancePage() {
    const { data: today, isLoading } = useAttendanceToday()
    const { checkIn, checkOut, startBreak, endBreak, anyPending } = useAttendanceActions()
    const elapsed = useLiveElapsedMinutes(today)
    const { data: history = [], isLoading: isLoadingHistory } = useQuery({
        queryKey: ['attendance', 'history', 30],
        queryFn: () => getAttendanceHistory(30),
    })
    // Readable by every signed-in user (GET /api/settings); what is quoted here is
    // the break the day allows for, beside the break actually taken.
    const { data: settings } = useQuery({ queryKey: ['appSettings'], queryFn: getAppSettings })
    const breakPolicy = describeBreakPolicy(settings)

    const status = today?.status ?? 'out'
    const isOut = status === 'out' || status === 'done'
    const isBreak = status === 'break'

    const stateLabel = isOut ? 'Not checked in' : isBreak ? 'On break' : 'Working'
    const elapsedDisplay = isOut && status !== 'done' ? '—' : formatElapsed(elapsed)

    // "This week" is Monday to Sunday (as timesheets run), not a rolling seven days.
    const anchorDate = today?.date ?? history[history.length - 1]?.date
    const thisWeekDays = useMemo(() => {
        if (!anchorDate) return []
        const monday = mondayOf(anchorDate)
        return history.filter((d) => d.date.slice(0, 10) >= monday && d.date.slice(0, 10) <= anchorDate.slice(0, 10)
            // A weekend is listed only when it carries hours (or is today).
            && (!isWeekend(d.date) || d.workedMinutes > 0 || d.date === today?.date))
    }, [history, anchorDate, today?.date])
    // Public holidays, so a day off for one reads as a holiday and not just "off".
    // The week can straddle New Year, hence a query per year it touches (same keys
    // as the leave pages, so usually already cached).
    const weekYears = [...new Set([anchorDate?.slice(0, 4), anchorDate ? mondayOf(anchorDate).slice(0, 4) : undefined])]
        .filter((y): y is string => !!y).map(Number)
    const holidayQueries = useQueries({
        queries: weekYears.map((year) => ({
            queryKey: ['holidays', year],
            queryFn: () => getHolidays(year),
            staleTime: 60 * 60 * 1000,
        })),
    })
    const holidayNames = useMemo(() => {
        const map = new Map<string, string>()
        for (const q of holidayQueries) {
            for (const h of q.data ?? []) map.set(h.date.slice(0, 10), h.englishName || h.localName)
        }
        return map
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [holidayQueries.map((q) => q.dataUpdatedAt).join(',')])

    /* The punctuality tiles read the same 30 days and the same server grades as the
       history table, so a tile and a row cannot disagree. A day counts as attended once
       it has a check-in; lateness is the server's verdict (`checkInLate`), which a short or still-open day carries too. */
    const attendedDays = history.filter((d) => d.checkInAt)
    const lateDays = history.filter((d) => d.checkInLate).length
    const shortDays = history.filter((d) => d.status === 'short').length
    const onTimePct = attendedDays.length > 0 ? Math.round(((attendedDays.length - lateDays) / attendedDays.length) * 100) : null
    const avgCheckInMinutes = attendedDays.length > 0
        ? Math.round(attendedDays.reduce((sum, d) => {
            const t = new Date(d.checkInAt!)
            return sum + t.getHours() * 60 + t.getMinutes()
        }, 0) / attendedDays.length)
        : null
    const clockLabel = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

    const todayHeader = useMemo(
        () => new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }),
        [],
    )

    const events: AttendanceEvent[] = today?.events ?? []

    return (
        <Stack spacing={2}>
            {/* Punctuality over the same 30 days. A tile is coloured only while there is something to look at. */}
            <StatGrid columns={4} flush>
                <StatCard
                    icon={<VerifiedRoundedIcon />} tone={onTimePct === null ? 'neutral' : onTimePct >= 90 ? 'success' : 'warning'}
                    label="On-time rate"
                    value={onTimePct === null ? '—' : `${onTimePct}%`}
                    sub={onTimePct === null ? 'No check-ins yet' : `${attendedDays.length - lateDays} of ${attendedDays.length} days on time`}
                    progress={onTimePct ?? undefined}
                />
                <StatCard
                    icon={<RunningWithErrorsRoundedIcon />} tone={lateDays > 0 ? 'warning' : 'neutral'}
                    label="Late check-ins" value={String(lateDays)}
                    sub={lateDays === 0 ? 'None in the last 30 days' : `day${lateDays === 1 ? '' : 's'} in the last 30`}
                />
                <StatCard
                    icon={<LoginRoundedIcon />} tone="info"
                    label="Average check-in"
                    value={avgCheckInMinutes === null ? '—' : clockLabel(avgCheckInMinutes)}
                    sub={avgCheckInMinutes === null ? 'No check-ins yet' : `across ${attendedDays.length} day${attendedDays.length === 1 ? '' : 's'}`}
                />
                <StatCard
                    icon={<TimerOffRoundedIcon />} tone={shortDays > 0 ? 'warning' : 'neutral'}
                    label="Short days" value={String(shortDays)}
                    sub={shortDays === 0 ? 'Every day met its target' : `under target in the last 30 days`}
                />
            </StatGrid>

            {/* The clock card, with the last 30 days' outcomes beside it. */}
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(4, 1fr)' }, gap: 1.75 }}>
                {/* The same dark card as the current week on My Timesheets: label and status tag on top, the figure in a lighter panel. */}
                <Box sx={{
                    gridColumn: { xs: '1 / -1', md: '1 / span 2' }, gridRow: { md: 1 },
                    background: 'linear-gradient(135deg, #1A1A2E 0%, #2D2D4E 100%)',
                    color: '#fff', borderRadius: '12px', p: '20px 22px', position: 'relative', overflow: 'hidden',
                    '&::before': {
                        content: '"⏱"', position: 'absolute', right: -10, bottom: -30,
                        fontSize: 140, opacity: 0.08, transform: 'rotate(-12deg)',
                    },
                    '& > *': { position: 'relative', zIndex: 1 },
                }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: '16px' }}>
                        <Box>
                            <Box sx={{ fontSize: 11, opacity: 0.7, textTransform: 'uppercase', letterSpacing: '0.08em', mb: '6px' }}>Today</Box>
                            <Box sx={{ fontSize: 18, fontWeight: 700, lineHeight: 1.15 }}>{todayHeader}</Box>
                            <Box sx={{ fontSize: 12, opacity: 0.75, mt: '4px' }}>
                                {!isOut && today?.checkInAt ? `Checked in at ${formatTime(today.checkInAt)}` : 'Not checked in yet'}
                            </Box>
                        </Box>
                        <Box component="span" sx={{
                            display: 'inline-flex', alignItems: 'center', gap: '6px', px: '10px', py: '4px', borderRadius: '12px',
                            fontSize: 11, fontWeight: 500, whiteSpace: 'nowrap',
                            bgcolor: isOut ? 'rgba(255,255,255,0.12)' : isBreak ? 'rgba(245,158,11,0.2)' : 'rgba(34,196,122,0.2)',
                            color: isOut ? 'rgba(255,255,255,0.75)' : isBreak ? '#FCD34D' : '#6EE7B7',
                        }}>
                            <Box component="span" sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: isOut ? 'text.disabled' : isBreak ? 'warning.main' : 'success.main' }} />
                            {stateLabel}
                        </Box>
                    </Box>
                    <Box sx={{ bgcolor: 'rgba(255,255,255,0.08)', borderRadius: '10px', p: '14px 16px' }}>
                        <Box sx={{ fontSize: 32, fontWeight: 700, fontVariantNumeric: 'tabular-nums', lineHeight: 1 }}>
                            {isLoading && !today ? '—' : elapsedDisplay}
                        </Box>
                        <Box sx={{ fontSize: 12, opacity: 0.7, mt: '6px' }}>
                            {isOut
                                ? (status === 'done' ? 'Day complete — back later? Check in again' : 'Click below to start your day')
                                : isBreak
                                    ? 'On break — resume when ready'
                                    : 'Hours worked today (breaks excluded)'}
                        </Box>
                    </Box>
                    <Stack direction="row" spacing={1} sx={{ mt: 1.75 }}>
                        {status === 'out' && (
                            <ClockButton
                                variant="primary"
                                onClick={() => checkIn.mutate()}
                                disabled={anyPending}
                                pending={checkIn.isPending}
                            >
                                ▶ Check In
                            </ClockButton>
                        )}
                        {status === 'done' && (
                            <>
                                <Typography sx={{ fontSize: 12, opacity: 0.85, alignSelf: 'center' }}>
                                    You've checked out for now.
                                </Typography>
                                <ClockButton
                                    variant="primary"
                                    onClick={() => checkIn.mutate()}
                                    disabled={anyPending}
                                    pending={checkIn.isPending}
                                >
                                    ▶ Check In Again
                                </ClockButton>
                            </>
                        )}
                        {status === 'in' && (
                            <>
                                <ClockButton
                                    variant="ghost"
                                    onClick={() => startBreak.mutate()}
                                    disabled={anyPending}
                                    pending={startBreak.isPending}
                                >
                                    ☕ Break
                                </ClockButton>
                                <ClockButton
                                    variant="primary"
                                    onClick={() => checkOut.mutate()}
                                    disabled={anyPending}
                                    pending={checkOut.isPending}
                                >
                                    Check Out
                                </ClockButton>
                            </>
                        )}
                        {status === 'break' && (
                            <>
                                <ClockButton
                                    variant="primary"
                                    onClick={() => endBreak.mutate()}
                                    disabled={anyPending}
                                    pending={endBreak.isPending}
                                >
                                    ▶ Resume
                                </ClockButton>
                                <ClockButton
                                    variant="ghost"
                                    onClick={() => checkOut.mutate()}
                                    disabled={anyPending}
                                    pending={checkOut.isPending}
                                >
                                    Check Out
                                </ClockButton>
                            </>
                        )}
                    </Stack>
                </Box>

                <Box sx={{ gridColumn: { xs: '1 / -1', md: '3 / span 2' }, gridRow: { md: 1 } }}>
                    <AttendanceBreakdown history={history} />
                </Box>
            </Box>

            {/* Two-up: today's sessions + this week's hours */}
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.75 }}>
                <Card title={`Today · ${todayHeader}`}>
                    <Stack spacing={1}>
                        {events.length === 0 ? (
                            <Box sx={{ textAlign: 'center', py: 4 }}>
                                <Typography sx={{ fontSize: 28 }}>⏰</Typography>
                                <Typography sx={{ fontSize: 13, color: 'text.disabled' }}>No activity yet today</Typography>
                            </Box>
                        ) : (
                            events.map((e, idx) => {
                                const isLast = idx === events.length - 1
                                const isActive = isLast && !isOut
                                return (
                                    <Box key={e.id} sx={{
                                        display: 'grid',
                                        gridTemplateColumns: '32px 1fr auto',
                                        gap: 1.5, alignItems: 'center',
                                        p: '10px 12px',
                                        bgcolor: isActive ? softBg('success') : 'action.hover',
                                        borderLeft: isActive ? `3px solid ${GREEN}` : 'none',
                                        borderRadius: '6px',
                                        fontSize: 12,
                                    }}>
                                        <Box sx={{
                                            width: 28, height: 28, borderRadius: '6px', bgcolor: 'background.paper',
                                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                                            fontSize: 13,
                                        }}>
                                            {EVENT_ICON[e.type]}
                                        </Box>
                                        <Box>
                                            <Typography sx={{
                                                fontSize: 12, fontWeight: 600, color: 'text.primary',
                                                fontVariantNumeric: 'tabular-nums',
                                            }}>
                                                {formatTime(e.at)}
                                            </Typography>
                                            <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>
                                                {EVENT_LABEL[e.type]}
                                            </Typography>
                                        </Box>
                                        <Box />
                                    </Box>
                                )
                            })
                        )}
                    </Stack>
                    <Box sx={{
                        mt: 1.75, pt: 1.75,
                        borderTop: '1px solid #F3F4F6',
                        display: 'flex', justifyContent: 'space-between',
                        fontSize: 12, color: 'text.secondary',
                    }}>
                        <span>
                            Total break time:{' '}
                            <Box component="strong" sx={{ color: 'text.primary' }}>
                                {today?.totalBreakMinutes ?? 0} min
                            </Box>
                            {breakPolicy && (
                                <Box component="span" sx={{ ml: 1, color: 'text.disabled' }}>{breakPolicy}</Box>
                            )}
                            <BreakVerdict variance={today?.breakVarianceMinutes} sx={{ ml: 1 }} />
                        </span>
                        <span>
                            Productive hours:{' '}
                            <Box component="strong" sx={{ color: 'text.primary' }}>
                                {elapsedDisplay}
                            </Box>
                        </span>
                    </Box>
                </Card>

                <Card title="This Week's Hours">
                    <Stack spacing={1.25}>
                        {thisWeekDays.map((day) => {
                            const dayName = new Date(`${day.date.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'long' })
                            const isInProgress = day.status === 'in-progress'
                            const isToday = day.date === today?.date
                            // A day nobody was expected to work reads as what it was, in its
                            // own colour, rather than as an empty bar that looks like absence.
                            const holidayName = holidayNames.get(day.date.slice(0, 10))
                            const offKind: 'leave' | 'holiday' | 'weekend' | null =
                                day.status === 'leave' ? 'leave'
                                    : day.status === 'off' ? (holidayName ? 'holiday' : 'weekend')
                                        : null
                            const offStyle = offKind === 'leave'
                                ? { color: 'info.dark', bar: BLUE, label: 'On leave', note: 'Approved leave' }
                                : offKind === 'holiday'
                                    ? { color: 'secondary.main', bar: 'secondary.main', label: 'Public holiday', note: holidayName }
                                    : offKind === 'weekend'
                                        ? { color: 'text.disabled', bar: 'divider', label: 'Day off', note: 'Weekend' }
                                        : null
                            // The day's own target from the server (net of the break,
                            // halved for a half day of leave); 8h for an older API.
                            const target = day.targetMinutes || 8 * 60
                            const pct = offStyle && day.workedMinutes === 0
                                ? (offKind === 'weekend' ? 0 : 100)
                                : Math.min(100, (day.workedMinutes / target) * 100)
                            const barColor = offStyle && day.workedMinutes === 0
                                ? offStyle.bar
                                : day.workedMinutes === 0
                                    ? 'divider'
                                    : isInProgress ? BLUE : day.shortByMinutes != null ? AMBER : GREEN
                            return (
                                <Box key={day.date}>
                                    <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
                                        <Stack direction="row" alignItems="center" spacing={0.75}>
                                            <Typography sx={{ fontSize: 12, color: day.workedMinutes === 0 && !isToday ? 'text.disabled' : 'text.primary' }}>
                                                {dayName}
                                            </Typography>
                                            {isToday && (
                                                <Box sx={{
                                                    bgcolor: '#DBEAFE', color: 'info.dark',
                                                    fontSize: 10, fontWeight: 500,
                                                    px: 0.75, py: '1px',
                                                    borderRadius: 10,
                                                }}>
                                                    Today
                                                </Box>
                                            )}
                                            {offStyle?.note && (
                                                <Typography component="span" sx={{ fontSize: 11, color: offStyle.color }}>
                                                    · {offStyle.note}
                                                </Typography>
                                            )}
                                        </Stack>
                                        <Typography sx={{
                                            fontSize: 12,
                                            fontWeight: offStyle && day.workedMinutes === 0 ? 500 : 400,
                                            color: offStyle && day.workedMinutes === 0
                                                ? offStyle.color
                                                : day.workedMinutes === 0 && !isToday ? 'text.disabled' : 'text.primary',
                                        }}>
                                            {offStyle && day.workedMinutes === 0
                                                ? offStyle.label
                                                : day.workedMinutes === 0 && !isToday
                                                    ? '—'
                                                    : `${formatElapsed(day.workedMinutes)}${isInProgress ? ' · ongoing' : ''}`}
                                        </Typography>
                                    </Stack>
                                    <Box sx={{ height: 6, bgcolor: 'divider', borderRadius: 3, overflow: 'hidden' }}>
                                        <Box sx={{ height: '100%', width: `${pct}%`, bgcolor: barColor, borderRadius: 3 }} />
                                    </Box>
                                </Box>
                            )
                        })}
                        {history.length === 0 && !isLoadingHistory && (
                            <Typography sx={{ fontSize: 12, color: 'text.secondary', textAlign: 'center', py: 2 }}>
                                No history yet — check in to start.
                            </Typography>
                        )}
                    </Stack>
                </Card>
            </Box>

            {/* History table */}
            <Card
                title="Attendance History"
                action={
                    <Select size="small" value="30" sx={{ fontSize: 12, '& .MuiSelect-select': { py: 0.5, px: 1.25 } }}>
                        <MenuItem value="30">Last 30 days</MenuItem>
                    </Select>
                }
                noPadding
            >
                <Box sx={{ overflowX: 'auto' }}>
                    <Table sx={{ width: '100%', borderCollapse: 'collapse' }}>
                        <TableHead>
                            <TableRow>
                                <TableCell sx={TH}>Date</TableCell>
                                <TableCell sx={TH}>Check In</TableCell>
                                <TableCell sx={TH}>Check Out</TableCell>
                                <TableCell sx={TH}>Break</TableCell>
                                <TableCell sx={TH}>Hours</TableCell>
                                <TableCell sx={TH}>Status</TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {isLoadingHistory ? (
                                <TableRow>
                                    <TableCell sx={TD} colSpan={6} align="center">
                                        <CircularProgress size={20} />
                                    </TableCell>
                                </TableRow>
                            ) : history.length === 0 ? (
                                <TableRow>
                                    <TableCell sx={{ ...TD, textAlign: 'center', color: 'text.disabled' }} colSpan={6}>
                                        No history yet.
                                    </TableCell>
                                </TableRow>
                            ) : (
                                history.slice().reverse().map((d) => (
                                    <TableRow key={d.date} sx={{ '&:last-child td': { borderBottom: 'none' }, '&:hover td': { bgcolor: 'action.hover' } }}>
                                        <TableCell sx={TD}>
                                            <Box component="strong" sx={{ fontWeight: d.date === today?.date ? 700 : 500 }}>
                                                {formatHistoryDate(d.date)}
                                            </Box>
                                        </TableCell>
                                        <TableCell sx={TD}>{d.checkInAt ? formatTime(d.checkInAt) : '—'}</TableCell>
                                        <TableCell sx={TD}>{d.checkOutAt ? formatTime(d.checkOutAt) : '—'}</TableCell>
                                        <TableCell sx={TD}>
                                            {d.totalBreakMinutes > 0 ? `${d.totalBreakMinutes} min` : '—'}
                                            <BreakVerdict variance={d.breakVarianceMinutes} sx={{ ml: 0.75 }} />
                                        </TableCell>
                                        <TableCell sx={TD}>{fmtHm(d.workedMinutes > 0 ? d.workedMinutes : null)}</TableCell>
                                        <TableCell sx={TD}>
                                            {d.status === 'in-progress'
                                                ? <StatusPill kind="in">In progress</StatusPill>
                                                : d.status === 'missing-checkout'
                                                    ? <StatusPill kind="late">No check-out</StatusPill>
                                                    : d.status === 'complete'
                                                    ? <StatusPill kind="in">Complete</StatusPill>
                                                    : d.status === 'late'
                                                        ? <StatusPill kind="late">Late arrival</StatusPill>
                                                        : d.status === 'short'
                                                            ? <StatusPill kind="break">{describeShortDay(d.shortByMinutes) ?? 'Short day'}</StatusPill>
                                                            : d.status === 'leave'
                                                                ? <StatusPill kind="leave">On leave</StatusPill>
                                                                : d.status === 'off'
                                                                    ? <StatusPill kind="out">Day off</StatusPill>
                                                                    : <StatusPill kind="out">
                                                                        {describeShortDay(d.shortByMinutes) ? `No record · ${describeShortDay(d.shortByMinutes)}` : 'No record'}
                                                                    </StatusPill>}
                                        </TableCell>
                                    </TableRow>
                                ))
                            )}
                        </TableBody>
                    </Table>
                </Box>
            </Card>
        </Stack>
    )
}

/**
 * The last 30 days at a glance: hours worked, and how the working days divided into
 * on time, late, absent and on leave. Built from the same history rows and server
 * grades as the table below, so the two cannot disagree. Weekends and public holidays
 * ('off') are not working days and are left out; a day never checked out of is counted
 * by what was recorded (nothing invented) and called out underneath.
 */
function AttendanceBreakdown({ history }: { history: AttendanceHistoryDay[] }) {
    const attended = history.filter((d) => d.checkInAt)
    const lateDays = attended.filter((d) => d.checkInLate).length
    const slices = [
        { label: 'On time', value: attended.length - lateDays, color: 'success.main' },
        { label: 'Late', value: lateDays, color: 'warning.main' },
        { label: 'Absent', value: history.filter((d) => d.status === 'absent').length, color: 'error.main' },
        { label: 'On leave', value: history.filter((d) => d.status === 'leave').length, color: 'info.main' },
    ]
    const total = slices.reduce((n, x) => n + x.value, 0)
    const workedMinutes = history.reduce((n, d) => n + d.workedMinutes, 0)
    const missing = history.filter((d) => d.status === 'missing-checkout').length
    const breakDays = history.filter((d) => d.totalBreakMinutes > 0)
    const avgBreak = breakDays.length > 0 ? Math.round(breakDays.reduce((n, d) => n + d.totalBreakMinutes, 0) / breakDays.length) : null

    return (
        <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '12px', p: '18px 20px', height: '100%', boxSizing: 'border-box' }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', mb: '14px' }}>
                <Box sx={{ fontSize: 13, fontWeight: 600, color: 'text.primary' }}>Last 30 days</Box>
                <Box sx={{ fontSize: 11, color: 'text.secondary' }}>{total} working day{total === 1 ? '' : 's'}</Box>
            </Box>
            {total === 0 ? (
                <Box sx={{ fontSize: 12, color: 'text.secondary' }}>No attendance recorded yet — check in to start.</Box>
            ) : (
                <>
                    <Box sx={{ fontSize: 26, fontWeight: 700, color: 'text.primary', lineHeight: 1, mb: '14px' }}>
                        {formatElapsed(workedMinutes)}
                        <Box component="span" sx={{ fontSize: 13, fontWeight: 500, color: 'text.secondary', ml: '6px' }}>
                            worked{attended.length > 0 ? ` · avg ${formatElapsed(Math.round(workedMinutes / attended.length))} a day` : ''}
                        </Box>
                    </Box>
                    <Box sx={{ height: 12, bgcolor: 'action.hover', borderRadius: '6px', overflow: 'hidden', display: 'flex', mb: '14px' }}>
                        {slices.filter((x) => x.value > 0).map((x) => (
                            <Box key={x.label} title={`${x.label}: ${x.value}`} sx={{ height: '100%', bgcolor: x.color, width: `${(x.value / total) * 100}%` }} />
                        ))}
                    </Box>
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        {slices.map((x) => (
                            <Box key={x.label} sx={{ display: 'grid', gridTemplateColumns: '10px 1fr auto auto', gap: '10px', alignItems: 'center' }}>
                                <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: x.color }} />
                                <Box sx={{ fontSize: 12, color: 'text.primary', fontWeight: 500 }}>{x.label}</Box>
                                <Box sx={{ fontSize: 12, color: 'text.primary', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                                    {x.value} day{x.value === 1 ? '' : 's'}
                                </Box>
                                <Box sx={{ fontSize: 11, color: 'text.secondary', minWidth: 38, textAlign: 'right' }}>
                                    {Math.round((x.value / total) * 100)}%
                                </Box>
                            </Box>
                        ))}
                    </Box>
                    {(avgBreak !== null || missing > 0) && (
                        <Box sx={{ mt: '14px', pt: '12px', borderTop: '1px solid', borderColor: 'divider', display: 'flex', flexDirection: 'column', gap: '4px', fontSize: 11, color: 'text.secondary' }}>
                            {avgBreak !== null && <Box>Average break {avgBreak} min a day</Box>}
                            {missing > 0 && (
                                <Box sx={{ color: 'warning.main', fontWeight: 600 }}>
                                    {missing} day{missing === 1 ? '' : 's'} with no check-out — those hours were not counted
                                </Box>
                            )}
                        </Box>
                    )}
                </>
            )}
        </Box>
    )
}

function ClockButton({
    onClick,
    disabled,
    pending,
    variant,
    children,
}: {
    onClick: () => void
    disabled: boolean
    pending: boolean
    variant: 'primary' | 'ghost'
    children: React.ReactNode
}) {
    const sx = variant === 'primary'
        ? { bgcolor: 'background.paper', color: 'info.dark', '&:hover': { bgcolor: softBg('info') } }
        : { bgcolor: 'rgba(255,255,255,0.15)', color: '#fff', border: '1px solid rgba(255,255,255,0.3)', '&:hover': { bgcolor: 'rgba(255,255,255,0.25)' } }
    return (
        <Button
            onClick={onClick}
            disabled={disabled}
            startIcon={pending ? <CircularProgress size={12} color="inherit" /> : null}
            sx={{
                textTransform: 'none',
                fontSize: 12, fontWeight: 500,
                px: 1.5, py: 1,
                flex: 1,
                boxShadow: 'none',
                ...sx,
            }}
        >
            {children}
        </Button>
    )
}

function Card({
    title,
    action,
    children,
    noPadding,
}: {
    title: string
    action?: React.ReactNode
    children: React.ReactNode
    noPadding?: boolean
}) {
    return (
        <Paper elevation={0} sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '10px', overflow: 'hidden' }}>
            <Box sx={{
                p: '14px 18px',
                borderBottom: '1px solid', borderColor: 'divider',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            }}>
                <Typography sx={{ fontSize: 14, fontWeight: 600, color: 'text.primary' }}>{title}</Typography>
                {action}
            </Box>
            <Box sx={{ p: noPadding ? 0 : '18px' }}>{children}</Box>
        </Paper>
    )
}
