import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import Box from '@mui/material/Box'
import CircularProgress from '@mui/material/CircularProgress'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import {
    getProjectActivityTypes,
    getProjectComponents,
    getProjects,
    getProjectTypes,
    getTimesheet,
    getTimesheetTaskOptions,
} from '../../lib/api'
import { describeMismatch } from '../../lib/daily-hours'
import { softBg } from '../../lib/theme-tokens'
import type { Timesheet } from '../../lib/types/timesheet'
import type { TimesheetEntry } from '../../lib/types/timesheet-entry'

/*
 * What was logged on each day of the timesheet's week. Shared by All Timesheets
 * (the HR Administrator's expanded row, as five day cards) and Team Timesheets
 * (the manager's View dialog, as a full-width day-by-day list with a week
 * summary) so the two reviewers read a week from the same figures.
 */

type Entry = {
    hours: number
    projectCode: string
    projectName: string | null
    task: string | null
    tags: string[]
    activities: string | null
    notes: string
}

type Day = {
    key: string
    name: string
    dateLabel: string
    total: number
    entries: Entry[]
    mismatch: string | null
    onLeave: boolean
    weekend: boolean
}

type Layout = 'cards' | 'list'

export default function TimesheetDailyBreakdown({
    ts,
    title = 'Daily breakdown',
    layout = 'cards',
    showSummary = false,
}: {
    ts: Timesheet
    title?: string | null
    layout?: Layout
    showSummary?: boolean
}) {
    const { data, isLoading } = useQuery({
        queryKey: ['timesheet', ts.id],
        queryFn: () => getTimesheet(ts.id),
    })
    const entries = useMemo(() => (data?.entries as TimesheetEntry[] | undefined) ?? [], [data])

    // Entries carry project, type, component and activity ids, not their names —
    // the detail endpoint returns the entity with no project loaded, so e.project
    // is never there. Same query keys the pages use, so these are cache reads
    // rather than second fetches.
    const { data: projects = [] } = useQuery({ queryKey: ['projects'], queryFn: getProjects })
    const { data: projectTypes = [] } = useQuery({ queryKey: ['projectTypes'], queryFn: getProjectTypes })
    const { data: components = [] } = useQuery({ queryKey: ['projectComponents'], queryFn: getProjectComponents })
    const { data: activityTypes = [] } = useQuery({ queryKey: ['projectActivityTypes'], queryFn: getProjectActivityTypes })
    const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects])
    const typeById = useMemo(() => new Map(projectTypes.map((t) => [t.id, t])), [projectTypes])
    const componentById = useMemo(() => new Map(components.map((c) => [c.id, c])), [components])
    const activityById = useMemo(() => new Map(activityTypes.map((a) => [a.id, a])), [activityTypes])
    // Titles for the rows logged against a task. Same endpoint as the editor's
    // picker, scoped to this sheet, so it lists every task a row here names.
    const { data: taskOptions = [] } = useQuery({
        queryKey: ['work-tasks', 'timesheet-options', ts.id],
        queryFn: () => getTimesheetTaskOptions(ts.id),
    })
    const taskById = useMemo(() => new Map(taskOptions.map((o) => [o.id, o])), [taskOptions])

    /* Each day is a calendar date and an entry belongs to the day whose date it
       carries. Both are dates, not instants, so the keys are built in UTC from the
       date part of periodStart and compared with the date part of the entry's
       own value. Building them from local midnight and reading them back through
       toISOString put every card a day behind east of Greenwich: Monday read
       "Nothing logged" while its rows sat under Tue, and Friday's never showed.
       Saturday and Sunday are listed only when something was logged on them —
       otherwise those hours counted in the total with no day showing them. */
    const days = useMemo<Day[]>(() => {
        const base = new Date(`${ts.periodStart.slice(0, 10)}T00:00:00Z`)
        const out: Day[] = []
        for (let i = 0; i < 7; i++) {
            const d = new Date(base)
            d.setUTCDate(base.getUTCDate() + i)
            const key = d.toISOString().slice(0, 10)
            const dayEntries = entries.filter((e) => e.date.slice(0, 10) === key)
            const weekend = i >= 5
            if (weekend && dayEntries.length === 0) continue
            const name = d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })
            const dateLabel = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
            const total = dayEntries.reduce((s, e) => s + Number(e.hoursWorked), 0)
            const rows = dayEntries.map((e): Entry => {
                const project = projectById.get(e.projectId) ?? e.project
                const type = e.projectTypeId != null ? typeById.get(e.projectTypeId)?.name : undefined
                const component = e.projectComponentId != null ? componentById.get(e.projectComponentId)?.name : undefined
                const activities = e.activityTypeIds
                    .map((id) => activityById.get(id)?.name)
                    .filter((n): n is string => !!n)
                const workTask = e.workTaskId != null ? taskById.get(e.workTaskId) : undefined
                const code = project?.code || project?.name || `Project #${e.projectId}`
                return {
                    hours: Number(e.hoursWorked),
                    projectCode: code,
                    projectName: project?.name && project.name !== code ? project.name : null,
                    task: workTask ? `Task: ${workTask.title}` : null,
                    // Blank parts are left out, so an untyped entry reads as project alone.
                    tags: [type, component].filter((t): t is string => !!t),
                    activities: activities.length > 0 ? activities.join(', ') : null,
                    notes: e.notes?.trim() ?? '',
                }
            })
            const onLeave = !weekend && (ts.onLeaveDays?.[i] ?? false)
            const mismatch = weekend ? null : describeMismatch(total, ts.attendanceMinutes?.[i], ts.dayMismatchMinutes?.[i])
            out.push({ key, name, dateLabel, total, entries: rows, mismatch, onLeave, weekend })
        }
        return out
    }, [entries, ts.periodStart, projectById, typeById, componentById, activityById, taskById, ts.onLeaveDays, ts.attendanceMinutes, ts.dayMismatchMinutes])

    if (isLoading && entries.length === 0) {
        return (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
                <CircularProgress size={20} />
            </Box>
        )
    }

    return (
        <>
            {title && (
                <Typography sx={{
                    fontSize: 11, color: 'text.secondary',
                    textTransform: 'uppercase', letterSpacing: '0.05em',
                    mb: 1,
                }}>
                    {title}
                </Typography>
            )}
            {showSummary && <WeekSummary days={days} />}
            {layout === 'list' ? <DayList days={days} /> : <DayCards days={days} />}
        </>
    )
}

/* ── Week summary ─────────────────────────────────────────────────────────── */

function WeekSummary({ days }: { days: Day[] }) {
    const total = days.reduce((s, d) => s + d.total, 0)
    const workDays = days.filter((d) => !d.weekend)
    const logged = workDays.filter((d) => d.total > 0).length
    const flagged = days.filter((d) => d.mismatch).length
    const byProject = new Map<string, number>()
    for (const d of days) for (const e of d.entries) {
        byProject.set(e.projectCode, (byProject.get(e.projectCode) ?? 0) + e.hours)
    }
    const projects = [...byProject.entries()].sort((a, b) => b[1] - a[1])

    return (
        <Box data-testid="week-summary" sx={{
            display: 'flex', flexWrap: 'wrap', alignItems: 'stretch', gap: 1, mb: 2,
        }}>
            <Stat label="Total" value={`${total.toFixed(1)}h`} emphasis />
            <Stat label="Days logged" value={`${logged} of ${workDays.length}`} />
            {flagged > 0 && (
                <Stat
                    label="Attendance"
                    value={`${flagged} ${flagged === 1 ? 'day differs' : 'days differ'}`}
                    tone="warning"
                />
            )}
            {projects.length > 0 && (
                <Box sx={{
                    flex: '1 1 240px', border: '1px solid', borderColor: 'divider', borderRadius: '8px',
                    px: 1.5, py: 1, minWidth: 0,
                }}>
                    <Typography sx={LABEL}>By project</Typography>
                    <Stack direction="row" flexWrap="wrap" useFlexGap spacing={0.75} sx={{ mt: 0.5 }}>
                        {projects.map(([code, hours]) => (
                            <Box key={code} component="span" sx={{
                                display: 'inline-flex', alignItems: 'center', gap: 0.75,
                                px: 1, py: '2px', borderRadius: '12px', fontSize: 12,
                                bgcolor: softBg('primary'), color: 'primary.dark',
                            }}>
                                <Box component="span" sx={{ fontWeight: 600 }}>{code}</Box>
                                <Box component="span">{hours.toFixed(1)}h</Box>
                            </Box>
                        ))}
                    </Stack>
                </Box>
            )}
        </Box>
    )
}

const LABEL = {
    fontSize: 10, fontWeight: 600, color: 'text.secondary',
    textTransform: 'uppercase' as const, letterSpacing: '0.05em',
}

function Stat({ label, value, emphasis = false, tone }: {
    label: string
    value: string
    emphasis?: boolean
    tone?: 'warning'
}) {
    return (
        <Box sx={{
            border: '1px solid', borderColor: tone ? `${tone}.light` : 'divider', borderRadius: '8px',
            bgcolor: tone ? softBg(tone) : 'transparent',
            px: 1.5, py: 1, minWidth: 110,
        }}>
            <Typography sx={LABEL}>{label}</Typography>
            <Typography sx={{
                fontSize: emphasis ? 20 : 15, fontWeight: 700, lineHeight: 1.3,
                color: tone ? `${tone}.dark` : emphasis ? 'primary.main' : 'text.primary',
            }}>
                {value}
            </Typography>
        </Box>
    )
}

/* ── Day flags ────────────────────────────────────────────────────────────── */

function Flag({ tone, children }: { tone: 'info' | 'warning'; children: string }) {
    return (
        <Box component="span" sx={{
            display: 'inline-block', px: 0.75, py: '1px', borderRadius: '4px',
            fontSize: 10, fontWeight: 600, lineHeight: 1.5,
            bgcolor: softBg(tone), color: `${tone}.dark`,
        }}>
            {children}
        </Box>
    )
}

/* ── List layout (the review dialog) ──────────────────────────────────────── */

function DayList({ days }: { days: Day[] }) {
    return (
        <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '8px', overflow: 'hidden' }}>
            {days.map((d, i) => {
                const isEmpty = d.entries.length === 0
                return (
                    <Box key={d.key} data-day={d.key} sx={{
                        display: 'grid',
                        gridTemplateColumns: { xs: '1fr', sm: '120px 1fr' },
                        borderTop: i === 0 ? 'none' : '1px solid', borderTopColor: 'divider',
                        bgcolor: isEmpty ? 'action.hover' : 'background.paper',
                    }}>
                        <Box sx={{
                            px: 1.75, py: 1.25,
                            borderRight: { xs: 'none', sm: '1px solid' }, borderRightColor: { sm: 'divider' },
                        }}>
                            <Stack direction={{ xs: 'row', sm: 'column' }} spacing={{ xs: 1, sm: 0 }} alignItems={{ xs: 'baseline', sm: 'flex-start' }}>
                                <Stack direction="row" spacing={0.75} alignItems="baseline">
                                    <Typography sx={{ fontSize: 13, fontWeight: 700, color: 'text.primary' }}>{d.name}</Typography>
                                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{d.dateLabel}</Typography>
                                </Stack>
                                <Typography sx={{
                                    fontSize: 18, fontWeight: 700, lineHeight: 1.3,
                                    color: isEmpty ? 'text.disabled' : 'text.primary',
                                }}>
                                    {d.total.toFixed(1)}h
                                </Typography>
                            </Stack>
                            {(d.onLeave || d.mismatch) && (
                                <Stack spacing={0.5} alignItems="flex-start" sx={{ mt: 0.5 }}>
                                    {d.onLeave && <Flag tone="info">On leave</Flag>}
                                    {d.mismatch && <Flag tone="warning">{d.mismatch}</Flag>}
                                </Stack>
                            )}
                        </Box>
                        <Box sx={{ px: 1.75, py: isEmpty ? 1.25 : 0.5, minWidth: 0, alignSelf: 'center' }}>
                            {isEmpty ? (
                                <Typography sx={{ fontSize: 12, color: 'text.disabled', fontStyle: 'italic' }}>
                                    Nothing logged
                                </Typography>
                            ) : (
                                d.entries.map((e, idx) => (
                                    <Box key={idx} sx={{
                                        display: 'grid', gridTemplateColumns: '48px 1fr', columnGap: 1.25,
                                        py: 1,
                                        borderTop: idx === 0 ? 'none' : '1px dashed', borderTopColor: 'divider',
                                    }}>
                                        <Box component="span" sx={{ fontWeight: 700, fontSize: 13, color: 'text.primary', textAlign: 'right' }}>
                                            {e.hours.toFixed(1)}h
                                        </Box>
                                        <EntryDetail entry={e} />
                                    </Box>
                                ))
                            )}
                        </Box>
                    </Box>
                )
            })}
        </Box>
    )
}

function EntryDetail({ entry: e }: { entry: Entry }) {
    return (
        <Box sx={{ minWidth: 0 }}>
            <Stack direction="row" flexWrap="wrap" useFlexGap columnGap={1} rowGap={0.25} alignItems="baseline">
                <Box component="span" sx={{ color: 'primary.main', fontWeight: 700, fontSize: 13 }}>{e.projectCode}</Box>
                {e.projectName && (
                    <Box component="span" sx={{ color: 'text.secondary', fontSize: 12 }}>{e.projectName}</Box>
                )}
                {e.task && (
                    <Box component="span" sx={{ color: 'text.primary', fontSize: 12, fontWeight: 500 }}>{e.task}</Box>
                )}
            </Stack>
            {(e.tags.length > 0 || e.activities) && (
                <Stack direction="row" flexWrap="wrap" useFlexGap spacing={0.5} alignItems="center" sx={{ mt: 0.5 }}>
                    {e.tags.map((t) => (
                        <Box key={t} component="span" sx={{
                            px: 0.75, py: '1px', borderRadius: '4px', fontSize: 11, fontWeight: 500,
                            bgcolor: 'action.selected', color: 'text.primary',
                        }}>
                            {t}
                        </Box>
                    ))}
                    {e.activities && (
                        <Box component="span" sx={{ fontSize: 11, color: 'text.secondary', ml: 0.25 }}>{e.activities}</Box>
                    )}
                </Stack>
            )}
            {e.notes && (
                <Box sx={{
                    mt: 0.75, pl: 1, borderLeft: '2px solid', borderLeftColor: 'divider',
                    fontSize: 12, color: 'text.secondary', whiteSpace: 'pre-line', overflowWrap: 'anywhere',
                }}>
                    {e.notes}
                </Box>
            )}
        </Box>
    )
}

/* ── Card layout (All Timesheets' expanded row) ───────────────────────────── */

function DayCards({ days }: { days: Day[] }) {
    return (
        <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`, gap: 1 }}>
            {days.map((d) => {
                const isEmpty = d.total === 0
                return (
                    <Box key={d.key} data-day={d.key} sx={{
                        bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider',
                        borderRadius: '6px', p: '10px 12px', minWidth: 0,
                    }}>
                        <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 0.75 }}>
                            <Typography sx={{
                                fontSize: 11, fontWeight: 600, color: 'text.secondary',
                                textTransform: 'uppercase', letterSpacing: '0.05em',
                            }}>
                                {d.name}
                                <Box component="span" sx={{ ml: 0.75, fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>
                                    {d.dateLabel}
                                </Box>
                            </Typography>
                            <Typography sx={{
                                fontSize: 13, fontWeight: 700,
                                color: isEmpty ? 'text.disabled' : 'text.primary',
                            }}>
                                {d.total.toFixed(1)}h
                            </Typography>
                        </Stack>
                        {d.onLeave && (
                            <Box sx={{ fontSize: 10, color: 'info.dark', mb: 0.5 }}>On leave</Box>
                        )}
                        {d.mismatch && (
                            <Box sx={{ fontSize: 10, color: 'warning.dark', fontWeight: 600, mb: 0.5 }}>{d.mismatch}</Box>
                        )}
                        <Box sx={{
                            fontSize: 11,
                            color: isEmpty ? 'text.disabled' : 'text.primary',
                            fontStyle: isEmpty ? 'italic' : 'normal',
                            lineHeight: 1.4,
                        }}>
                            {isEmpty ? (
                                <span>Nothing logged</span>
                            ) : (
                                d.entries.map((e, idx) => {
                                    const detail = [e.task, ...e.tags, e.activities].filter(Boolean).join(' · ')
                                    return (
                                        <Box key={idx} sx={{
                                            py: '4px',
                                            borderTop: idx === 0 ? 'none' : '1px dashed',
                                            borderTopColor: 'divider',
                                        }}>
                                            <Stack direction="row" spacing={0.75} alignItems="baseline">
                                                <Box component="span" sx={{ fontWeight: 700, fontSize: 11, minWidth: 34 }}>
                                                    {e.hours.toFixed(1)}h
                                                </Box>
                                                <Box component="span" sx={{ color: 'primary.main', fontWeight: 600, fontSize: 11 }}>
                                                    {e.projectCode}
                                                </Box>
                                            </Stack>
                                            {detail && (
                                                <Box sx={{ color: 'text.secondary', fontSize: 10, pl: '40px' }}>
                                                    {detail}
                                                </Box>
                                            )}
                                            {e.notes && (
                                                <Box sx={{ color: 'text.secondary', fontSize: 10, fontStyle: 'italic', pl: '40px' }}>
                                                    {e.notes}
                                                </Box>
                                            )}
                                        </Box>
                                    )
                                })
                            )}
                        </Box>
                    </Box>
                )
            })}
        </Box>
    )
}
