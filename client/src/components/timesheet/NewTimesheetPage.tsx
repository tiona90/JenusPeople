import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import MenuItem from '@mui/material/MenuItem'
import Select from '@mui/material/Select'
import Snackbar from '@mui/material/Snackbar'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded'
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded'
import CloseRoundedIcon from '@mui/icons-material/CloseRounded'
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded'
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded'
import LockRoundedIcon from '@mui/icons-material/LockRounded'
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded'
import {
    createTimesheet,
    createTimesheetEntry,
    deleteTimesheetEntry,
    getAnnualLeaves,
    getLeaveTypes,
    getMyTimesheets,
    getProjects,
    getProjectActivityTypes,
    getProjectComponents,
    getProjectTypes,
    getTimesheet,
    getTimesheetTaskOptions,
    recallTimesheet,
    submitTimesheet,
    updateTimesheetEntry,
} from '../../lib/api'
import { canRecallTimesheet, weekendLockedNote } from '../../lib/timesheet-week'
import { useStore } from '../../lib/mobx'
import { formatElapsed, formatTime12, useAttendanceToday, useLiveElapsedMinutes } from '../../lib/hooks/useAttendance'
import { retainedActivityIds } from '../../lib/project-activities'
import { retainedComponentId } from '../../lib/project-components'
import { projectOptionsFor, retainedProjectId, typeOptionsFrom } from '../../lib/project-types'
import {
    fillSingleOptions, isLockedToSingle, narrowingColumns, narrowingOptions, retainedOption,
    type NarrowingCatalogues, type NarrowingColumns,
} from '../../lib/timesheet-columns'
import { copyableWorkTaskId, isPickable, projectIdForTask, projectTypeIdForTask, retainedWorkTaskId, taskOptionLabel, taskOptionsForRow } from '../../lib/timesheet-tasks'
import type { Project, TimesheetTaskOption, UserInfo } from '../../lib/types'
import type { Timesheet, TimesheetStatus } from '../../lib/types/timesheet'
import type { TimesheetEntry } from '../../lib/types/timesheet-entry'
import { softBg, type SxColor } from '../../lib/theme-tokens'
import { describeLeaveDay, leaveDaysFor, weekTarget, type LeaveDay } from '../../lib/timesheet-leave-days'
import { useWeekTarget } from '../../lib/use-week-target'
import { NOTES_MAX_LENGTH, validateTimesheetTask, type TimesheetTaskFieldErrors } from '../../lib/validation/timesheet'

const BLUE = 'primary.main'
const GREEN = 'success.main'
const AMBER = 'warning.main'

const STATUS_BADGE: Record<TimesheetStatus, { bg: SxColor; color: string; label: string }> = {
    Draft: { bg: softBg('info'), color: 'info.dark', label: 'Draft' },
    Submitted: { bg: softBg('warning'), color: 'warning.dark', label: 'Submitted' },
    Approved: { bg: softBg('success'), color: 'success.dark', label: 'Approved' },
    Rejected: { bg: softBg('error'), color: 'error.dark', label: 'Rejected' },
    Resubmitted: { bg: softBg('primary'), color: 'primary.dark', label: 'Resubmitted' },
}

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const FULL_DOW = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

// The main row of a task card: the pickers, hours, and the remove button. The optional
// Approved project (a Tasks-page task, which fills in the project when picked) sits on
// its own line above it, and the description on a full-width line below — neither is
// part of this grid.
// Every flexible track is minmax(0, …): a bare `fr` has a min-content floor, so one
// long project name widened its column, pushed the row past the card's edge (the
// remove button went off-screen) and broke the captions' alignment with the fields.
// Long values truncate with an ellipsis instead.
// Type, Component and Activity are asked only when their catalogue leaves something
// to choose (`narrowingColumns`), so the grid and its captions are built per sheet.
function taskGrid(shown: NarrowingColumns): string {
    return [
        'minmax(0, 1.6fr)', // Project
        ...(shown.type ? ['minmax(0, 1fr)'] : []),
        ...(shown.component ? ['minmax(0, 1fr)'] : []),
        ...(shown.activity ? ['minmax(0, 1fr)'] : []),
        '72px',             // Hours
        '42px',             // Remove
    ].join(' ')
}
function taskHeaders(shown: NarrowingColumns): { label: string; align?: 'center' }[] {
    return [
        { label: 'Project' },
        ...(shown.type ? [{ label: 'Type' }] : []),
        ...(shown.component ? [{ label: 'Component' }] : []),
        ...(shown.activity ? [{ label: 'Activity' }] : []),
        { label: 'Hours', align: 'center' as const },
        { label: '' },
    ]
}
// Inner padding of a task card.
const TASK_CARD_PAD = '12px'

// The small uppercase caption over a field. Each entry card carries its own, directly
// above the fields they name — a strip above the first card sat over the Approved
// project line instead and read as its label.
const TASK_CAPTION_SX = {
    fontSize: 10.5, fontWeight: 700,
    color: 'text.disabled',
    textTransform: 'uppercase', letterSpacing: '0.06em',
    lineHeight: 1.4,
} as const

// Applied to the outlined-input root — a Select *is* that root, a TextField nests it,
// hence the two shapes below.
const TASK_FIELD_SX = {
    height: 42,
    // A grid item's min-width defaults to its content; 0 lets it shrink to its track.
    minWidth: 0,
    width: '100%',
    fontSize: 13,
    borderRadius: '8px',
    bgcolor: 'background.paper',
    '& .MuiOutlinedInput-notchedOutline': {
        borderColor: 'divider',
        borderRadius: '8px',
        transition: 'border-color 0.15s',
    },
    '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: 'text.secondary' },
    '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: 'primary.main', borderWidth: '2px' },
    '&.Mui-error .MuiOutlinedInput-notchedOutline': { borderColor: 'error.main' },
    '&.Mui-disabled': { bgcolor: 'action.hover' },
    // Block with a line-height rather than flex: an ellipsis never applies to the
    // anonymous text item of a flex box, so a long value would just be clipped.
    '& .MuiSelect-select': {
        py: 0, pl: '12px',
        display: 'block',
        lineHeight: '40px',
        minHeight: 0,
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
    },
    '& .MuiInputBase-input': { py: 0, px: '12px', height: '100%', boxSizing: 'border-box' },
    '& input::placeholder': { opacity: 1, color: 'text.disabled' },
}
const TASK_TEXTFIELD_SX = { '& .MuiOutlinedInput-root': TASK_FIELD_SX }
// The description holds up to NOTES_MAX_LENGTH (1,000+ words), so it grows with its text
// instead of keeping the selects' fixed height.
const NOTES_TEXTFIELD_SX = {
    '& .MuiOutlinedInput-root': {
        ...TASK_FIELD_SX,
        height: 'auto',
        minHeight: 42,
        py: '10px',
        alignItems: 'flex-start',
        '& .MuiInputBase-input': { py: 0, px: '12px', lineHeight: 1.6 },
        '& textarea::placeholder': { opacity: 1, color: 'text.disabled' },
    },
}

type Task = {
    _id: string
    serverId?: string
    projectTypeId: string
    projectId: string
    projectComponentId: string
    activityTypeIds: string[]
    // The *work* task the hours went on (a Tasks-page task), not this row — the
    // editor already calls its rows tasks. '' is none.
    workTaskId: string
    hours: string
    notes: string
}
type DayBucket = { tasks: Task[]; open: boolean }

function startOfWeek(date: Date) {
    const d = new Date(date)
    d.setHours(0, 0, 0, 0)
    const day = d.getDay()
    const diff = day === 0 ? -6 : 1 - day
    d.setDate(d.getDate() + diff)
    return d
}

function isoDate(d: Date) {
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${y}-${m}-${day}`
}

function addDays(d: Date, n: number) {
    const c = new Date(d)
    c.setDate(c.getDate() + n)
    return c
}

function newTask(): Task {
    return { _id: Math.random().toString(36).slice(2, 11), projectTypeId: '', projectId: '', projectComponentId: '', activityTypeIds: [], workTaskId: '', hours: '', notes: '' }
}

function newDayBucket(open: boolean): DayBucket {
    return { tasks: [newTask()], open }
}

function isoDateOnly(value: string) {
    return value.split('T')[0]
}

function formatWeekRange(weekStart: Date): string {
    const sunday = addDays(weekStart, 6)
    const sameMonth = weekStart.getMonth() === sunday.getMonth() && weekStart.getFullYear() === sunday.getFullYear()
    if (sameMonth) {
        const tail = sunday.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
        return `Week of ${weekStart.getDate()} – ${sunday.getDate()} ${tail}`
    }
    const fmt = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    return `Week of ${fmt(weekStart)} – ${fmt(sunday)} ${sunday.getFullYear()}`
}

function buildEmptyBuckets(weekStart: Date, todayIso: string): Record<string, DayBucket> {
    const out: Record<string, DayBucket> = {}
    const keys = Array.from({ length: 7 }, (_, i) => isoDate(addDays(weekStart, i)))
    const weekHasToday = keys.includes(todayIso)
    for (let i = 0; i < 7; i++) {
        const key = keys[i]
        const isFuture = key > todayIso
        const open = isFuture ? false : weekHasToday ? key === todayIso : i === 0
        out[key] = newDayBucket(open)
    }
    return out
}

function buildBucketsFromEntries(
    weekStart: Date,
    todayIso: string,
    entries: TimesheetEntry[],
): Record<string, DayBucket> {
    const out = buildEmptyBuckets(weekStart, todayIso)
    Object.keys(out).forEach((k) => { out[k].tasks = [] })
    for (const entry of entries) {
        const key = isoDateOnly(entry.date)
        if (!out[key]) continue
        out[key].tasks.push({
            _id: entry.id,
            serverId: entry.id,
            projectTypeId: entry.projectTypeId != null ? String(entry.projectTypeId) : '',
            projectId: String(entry.projectId),
            projectComponentId: entry.projectComponentId != null ? String(entry.projectComponentId) : '',
            activityTypeIds: entry.activityTypeIds.map(String),
            workTaskId: entry.workTaskId != null ? String(entry.workTaskId) : '',
            hours: String(entry.hoursWorked),
            notes: entry.notes ?? '',
        })
    }
    for (const k of Object.keys(out)) {
        if (out[k].tasks.length === 0) out[k].tasks.push(newTask())
    }
    return out
}

export default function NewTimesheetPage({ user }: { user: UserInfo }) {
    const queryClient = useQueryClient()
    const { uiStore } = useStore()

    const todayIso = useMemo(() => {
        const d = new Date()
        d.setHours(0, 0, 0, 0)
        return isoDate(d)
    }, [])

    const [weekStart, setWeekStart] = useState<Date>(() => {
        const pending = uiStore.consumePendingWeekStart()
        if (pending) {
            const parsed = new Date(pending)
            if (!isNaN(parsed.getTime())) return startOfWeek(parsed)
        }
        return startOfWeek(new Date())
    })
    const periodStartIso = isoDate(weekStart)
    const periodEndIso = isoDate(addDays(weekStart, 6))

    const dayDates = useMemo(
        () => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)),
        [weekStart],
    )

    const { data: myTimesheets = [] } = useQuery({
        queryKey: ['timesheets', 'mine'],
        queryFn: () => getMyTimesheets(),
    })

    const currentTs: Timesheet | undefined = useMemo(() => {
        const matches = myTimesheets.filter((t) => isoDateOnly(t.periodStart) === periodStartIso)
        if (matches.length === 0) return undefined
        const draft = matches.find((t) => t.status === 'Draft' || t.status === 'Rejected')
        return draft ?? matches.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0]
    }, [myTimesheets, periodStartIso])

    const { data: tsDetail, isLoading: isLoadingDetail } = useQuery({
        queryKey: ['timesheet', currentTs?.id],
        queryFn: () => getTimesheet(currentTs!.id),
        enabled: !!currentTs?.id,
    })

    const [buckets, setBuckets] = useState<Record<string, DayBucket>>(() =>
        buildEmptyBuckets(startOfWeek(new Date()), todayIso),
    )

    const lastLoadedKeyRef = useRef<string>('')
    const stackRef = useRef<HTMLDivElement | null>(null)
    const hasScrolledToToday = useRef(false)

    useEffect(() => {
        const cacheKey = currentTs
            ? `ts:${currentTs.id}:${tsDetail ? 'loaded' : 'pending'}:${(tsDetail?.entries?.length ?? 0)}`
            : `empty:${periodStartIso}`

        if (cacheKey === lastLoadedKeyRef.current) return

        if (currentTs && tsDetail && tsDetail.id === currentTs.id) {
            const entries = (tsDetail.entries ?? []) as TimesheetEntry[]
            setBuckets(buildBucketsFromEntries(weekStart, todayIso, entries))
            setIsDirty(false)
            lastLoadedKeyRef.current = cacheKey
        } else if (!currentTs) {
            setBuckets(buildEmptyBuckets(weekStart, todayIso))
            setIsDirty(false)
            lastLoadedKeyRef.current = cacheKey
        }
    }, [currentTs, tsDetail, weekStart, todayIso, periodStartIso])

    const [isDirty, setIsDirty] = useState(false)
    const [pendingNavPath, setPendingNavPath] = useState<string | null>(null)
    const [showSubmitConfirm, setShowSubmitConfirm] = useState(false)
    const [error, setError] = useState('')
    const [taskErrors, setTaskErrors] = useState<Record<string, TimesheetTaskFieldErrors>>({})
    const [pendingMode, setPendingMode] = useState<'draft' | 'submit' | 'recall' | null>(null)
    const [snack, setSnack] = useState<string>('')

    // Approved leave locks the days it covers in full; a half day only says so.
    const { data: leaves = [] } = useQuery({ queryKey: ['annualLeaves'], queryFn: getAnnualLeaves })
    const { data: leaveTypes = [] } = useQuery({ queryKey: ['leaveTypes'], queryFn: getLeaveTypes })
    const leaveDays = useMemo(
        () => leaveDaysFor(leaves ?? [], leaveTypes ?? [], user.id, dayDates.map(isoDate)),
        [leaves, leaveTypes, user.id, dayDates],
    )
    const isLeaveLocked = (key: string) => leaveDays.get(key)?.halfDay === null
    const { weekly: weeklyHours, holidays: publicHolidays } = useWeekTarget()

    const { data: projects = [] } = useQuery({ queryKey: ['projects'], queryFn: getProjects })
    const activeProjects = projects.filter((p) => p.isActive)
    const { data: activityTypes = [] } = useQuery({ queryKey: ['projectActivityTypes'], queryFn: getProjectActivityTypes })
    const activeActivityTypes = activityTypes.filter((a) => a.isActive)
    const { data: components = [] } = useQuery({ queryKey: ['projectComponents'], queryFn: getProjectComponents })
    const activeComponents = components.filter((c) => c.isActive)
    const { data: projectTypes = [] } = useQuery({ queryKey: ['projectTypes'], queryFn: getProjectTypes })
    // The Task picker: the owner's open tasks, plus any a row on this sheet names.
    const { data: taskOptions = [] } = useQuery({
        queryKey: ['work-tasks', 'timesheet-options', currentTs?.id ?? 'mine'],
        queryFn: () => getTimesheetTaskOptions(currentTs?.id),
    })
    // Only types some visible project is classified as — see typeOptionsFrom.
    const activeProjectTypes = useMemo(
        () => typeOptionsFrom(activeProjects, projectTypes.filter((t) => t.isActive)),
        [activeProjects, projectTypes],
    )
    // The three narrowing columns: shown only when there is something to choose.
    const catalogues: NarrowingCatalogues = useMemo(
        () => ({ types: activeProjectTypes, components: activeComponents, activities: activeActivityTypes }),
        [activeProjectTypes, activeComponents, activeActivityTypes],
    )
    const shown = useMemo(() => narrowingColumns(catalogues), [catalogues])
    // The whole catalogues, inactive included: only to name a stored value the options no longer offer.
    const retainFrom: NarrowingCatalogues = useMemo(
        () => ({ types: projectTypes, components, activities: activityTypes }),
        [projectTypes, components, activityTypes],
    )

    const { data: attendanceToday } = useAttendanceToday()
    const attendanceMinutes = useLiveElapsedMinutes(attendanceToday)
    const attendanceActive = attendanceToday && (attendanceToday.status === 'in' || attendanceToday.status === 'break' || attendanceToday.status === 'done')

    const autoFillToday = () => {
        if (!attendanceToday || !attendanceActive) return
        setIsDirty(true)
        const key = todayIso
        const bucket = buckets[key]
        if (!bucket) return
        const hours = (attendanceMinutes / 60).toFixed(1)
        setBuckets((b) => {
            const tasks = b[key].tasks
            const targetIdx = tasks.findIndex((t) => !t.hours.trim())
            if (targetIdx === -1) {
                return { ...b, [key]: { ...b[key], tasks: [...tasks, { ...newTask(), hours }], open: true } }
            }
            const updated = tasks.map((t, i) => (i === targetIdx ? { ...t, hours } : t))
            return { ...b, [key]: { ...b[key], tasks: updated, open: true } }
        })
    }

    const status: TimesheetStatus = currentTs?.status ?? 'Draft'
    const isEditable = status === 'Draft' || status === 'Rejected' || !currentTs
    const badge = STATUS_BADGE[status]

    const weekTotal = dayDates.reduce((sum, d) => {
        const bucket = buckets[isoDate(d)]
        if (!bucket) return sum
        return sum + bucket.tasks.reduce((s, t) => {
            const h = parseFloat(t.hours)
            return s + (isNaN(h) ? 0 : h)
        }, 0)
    }, 0)

    const daysLogged = dayDates.slice(0, 5).filter((d) => {
        if (isLeaveLocked(isoDate(d))) return false
        const bucket = buckets[isoDate(d)]
        if (!bucket) return false
        return bucket.tasks.some((t) => {
            const h = parseFloat(t.hours)
            return !isNaN(h) && h > 0
        })
    }).length

    // The configured weekly target spread over Mon–Fri, less approved leave (a half day counts half).
    const target = weekTarget(dayDates.map(isoDate), leaveDays, weeklyHours / 5, publicHolidays)
    const remaining = Math.max(0, target.hours - weekTotal)
    const progressPct = target.hours > 0 ? Math.min(100, (weekTotal / target.hours) * 100) : 100

    const toggleDay = (key: string) =>
        setBuckets((b) => ({ ...b, [key]: { ...b[key], open: !b[key].open } }))

    const addTask = (key: string) =>
        setBuckets((b) => ({ ...b, [key]: { ...b[key], tasks: [...b[key].tasks, newTask()] } }))

    const clearTaskError = (taskId: string) =>
        setTaskErrors((prev) => {
            if (!prev[taskId]) return prev
            const next = { ...prev }
            delete next[taskId]
            return next
        })

    const removeTask = (key: string, taskId: string) => {
        clearTaskError(taskId)
        const removedTask = buckets[key]?.tasks.find((t) => t._id === taskId)
        if (removedTask?.serverId) setIsDirty(true)
        setBuckets((b) => {
            const tasks = b[key].tasks
            if (tasks.length === 1) {
                return { ...b, [key]: { ...b[key], tasks: [newTask()] } }
            }
            return { ...b, [key]: { ...b[key], tasks: tasks.filter((t) => t._id !== taskId) } }
        })
    }

    const isDayUntouched = (key: string) => {
        const bucket = buckets[key]
        return !!bucket && !bucket.tasks.some((t) => t.projectId || t.hours.trim() || t.notes.trim())
    }

    // Later weekdays that are still unlocked and completely empty — the days a
    // "copy to rest of week" is allowed to fill in. Future-locked days and days
    // that already have something typed into them are left alone.
    const copyTargets = (key: string) =>
        dayDates.slice(0, 5)
            .map(isoDate)
            .filter((target) => target > key && target <= todayIso && !isLeaveLocked(target) && isDayUntouched(target))

    const copyToRestOfWeek = (key: string) => {
        setIsDirty(true)
        const seen = new Set<string>()
        const template = (buckets[key]?.tasks ?? []).filter((t) => {
            if (!t.projectId) return false
            // The server's one-entry-per-date key; activities are not part of it, the description is.
            const pair = `${t.projectTypeId}|${t.projectId}|${t.projectComponentId}|${t.workTaskId}|${t.notes.trim().toLowerCase()}`
            if (seen.has(pair)) return false
            seen.add(pair)
            return true
        })
        const targets = copyTargets(key)
        if (template.length === 0 || targets.length === 0) return

        setBuckets((b) => {
            const next = { ...b }
            for (const target of targets) {
                next[target] = {
                    ...b[target],
                    open: true,
                    // Hours and notes stay blank — only the repetitive picks carry over.
                    tasks: template.map((t) => ({
                        ...newTask(),
                        projectTypeId: t.projectTypeId,
                        projectId: t.projectId,
                        projectComponentId: t.projectComponentId,
                        activityTypeIds: [...t.activityTypeIds],
                        // A task closed since, or no longer the owner's, stays behind.
                        workTaskId: copyableWorkTaskId(t.workTaskId, taskOptions),
                    })),
                }
            }
            return next
        })
        setSnack(`Copied to ${targets.length} day${targets.length === 1 ? '' : 's'}`)
    }

    const updateTask = (key: string, taskId: string, field: keyof Omit<Task, '_id' | 'serverId'>, value: string) => {
        setIsDirty(true)
        clearTaskError(taskId)
        setBuckets((b) => ({
            ...b,
            [key]: {
                ...b[key],
                tasks: b[key].tasks.map((t) => {
                    if (t._id !== taskId) return t
                    const next = { ...t, [field]: value } as Task

                    // Switching type can strand a project it does not apply to,
                    // and that in turn can strand the activity — the same
                    // narrowing cascading one column further left.
                    if (field === 'projectTypeId') {
                        next.projectId = retainedProjectId(next.projectId, value, activeProjects)
                    }

                    // Task is the row's first pick: it decides the project.
                    if (field === 'workTaskId' && value) {
                        const taskProjectId = projectIdForTask(value, taskOptions)
                        if (taskProjectId) next.projectId = taskProjectId
                    }

                    // When the project moves, the type follows one of two rules. A type
                    // nobody chose — filled in because the old project left exactly one,
                    // or never shown at all — does not outlive the project it was filled
                    // in for; otherwise it would narrow the Project picker to the projects
                    // carrying it and lock the user out of every other, with nothing on
                    // screen to clear. A type the user did choose is kept while the new
                    // project carries it and goes when it does not, which the server
                    // would refuse on save.
                    if ((field === 'projectId' || field === 'workTaskId') && next.projectId !== t.projectId) {
                        const previous = activeProjects.find((p) => String(p.id) === t.projectId)
                        const chosen = shown.type && !isLockedToSingle(narrowingOptions(previous, catalogues).types, t.projectTypeId)
                        const incoming = activeProjects.find((p) => String(p.id) === next.projectId)
                        const carried = incoming ? narrowingOptions(incoming, catalogues).types.some((pt) => String(pt.id) === next.projectTypeId) : false
                        next.projectTypeId = chosen && carried ? next.projectTypeId : ''
                    }

                    // A task that names a type sets it too, while its project still carries it
                    // (the server would refuse one it has since dropped).
                    if (field === 'workTaskId' && value) {
                        const taskTypeId = projectTypeIdForTask(value, taskOptions)
                        const project = activeProjects.find((p) => String(p.id) === next.projectId)
                        if (taskTypeId && project && narrowingOptions(project, catalogues).types.some((pt) => String(pt.id) === taskTypeId))
                            next.projectTypeId = taskTypeId
                    }

                    // Switching project can strand an activity or a component the
                    // new one has not declared, or a task on another project, which
                    // the server would reject on save.
                    if (field === 'projectId' || field === 'projectTypeId' || field === 'workTaskId') {
                        const project = activeProjects.find((p) => String(p.id) === next.projectId)
                        next.activityTypeIds = retainedActivityIds(next.activityTypeIds, project, activeActivityTypes)
                        next.projectComponentId = retainedComponentId(next.projectComponentId, project, activeComponents)
                        next.workTaskId = retainedWorkTaskId(next.workTaskId, next.projectId, taskOptions)
                        // What the project leaves exactly one answer for is filled in, not asked —
                        // blanks only, after retention has decided what survives the change.
                        return fillSingleOptions(next, project, catalogues)
                    }
                    return next
                }),
            },
        }))
    }

    const updateTaskActivities = (key: string, taskId: string, ids: string[]) => {
        setIsDirty(true)
        clearTaskError(taskId)
        setBuckets((b) => ({
            ...b,
            [key]: {
                ...b[key],
                tasks: b[key].tasks.map((t) => t._id !== taskId ? t : { ...t, activityTypeIds: ids }),
            },
        }))
    }

    // Validates every task against the zod schema (mirrors the server-side
    // TimesheetEntryValidator + project/hours pairing) and returns a map of
    // per-task field errors keyed by task id, for inline display.
    const collectTaskErrors = (): Record<string, TimesheetTaskFieldErrors> => {
        const errs: Record<string, TimesheetTaskFieldErrors> = {}
        for (const d of dayDates) {
            const key = isoDate(d)
            const bucket = buckets[key]
            if (!bucket) continue
            for (const t of bucket.tasks) {
                const fieldErrors = validateTimesheetTask(t)
                if (fieldErrors.projectId || fieldErrors.hours || fieldErrors.notes) errs[t._id] = fieldErrors
            }
        }
        return errs
    }

    const collectValidTasks = (): { task: Task; date: string }[] => {
        const out: { task: Task; date: string }[] = []
        for (const d of dayDates) {
            const key = isoDate(d)
            const bucket = buckets[key]
            if (!bucket) continue
            for (const t of bucket.tasks) {
                if (!t.projectId) continue
                const h = parseFloat(t.hours)
                if (isNaN(h) || h <= 0) continue
                out.push({ task: t, date: key })
            }
        }
        return out
    }

    const handleSave = async (mode: 'draft' | 'submit') => {
        if (!isEditable) return
        const errs = collectTaskErrors()
        if (Object.keys(errs).length > 0) {
            setTaskErrors(errs)
            setError('Please fix the highlighted entries before saving.')
            return
        }
        setTaskErrors({})

        const valid = collectValidTasks()
        if (mode === 'submit' && valid.length === 0) {
            setError('Add at least one entry before submitting.')
            return
        }

        setError('')
        setPendingMode(mode)
        try {
            let ts: Timesheet | undefined = currentTs
            if (!ts) {
                ts = await createTimesheet({ periodStart: periodStartIso, periodEnd: periodEndIso })
            }
            const tsId = ts.id

            const existingEntries = ((tsDetail?.entries ?? []) as TimesheetEntry[])
                .filter((e) => e.timesheetId === tsId)

            const uiServerIds = new Set(
                valid.map((x) => x.task.serverId).filter((id): id is string => !!id),
            )
            const toDelete = existingEntries.filter((e) => !uiServerIds.has(e.id))
            const toCreate = valid.filter((x) => !x.task.serverId)
            const toUpdate = valid.filter((x) => !!x.task.serverId)

            for (const e of toDelete) {
                await deleteTimesheetEntry(tsId, e.id)
            }
            const createdEntries: TimesheetEntry[] = []
            for (const x of toCreate) {
                const created = await createTimesheetEntry(tsId, {
                    timesheetId: tsId,
                    projectId: Number(x.task.projectId),
                    activityTypeIds: x.task.activityTypeIds.map(Number),
                    projectTypeId: x.task.projectTypeId ? Number(x.task.projectTypeId) : null,
                    projectComponentId: x.task.projectComponentId ? Number(x.task.projectComponentId) : null,
                    workTaskId: x.task.workTaskId ? Number(x.task.workTaskId) : null,
                    date: x.date,
                    hoursWorked: parseFloat(x.task.hours),
                    notes: x.task.notes.trim() || null,
                })
                createdEntries.push(created)
            }
            for (const x of toUpdate) {
                const existing = existingEntries.find((e) => e.id === x.task.serverId)
                if (!existing) continue
                const same =
                    String(existing.projectId) === x.task.projectId
                    && existing.activityTypeIds.length === x.task.activityTypeIds.length && x.task.activityTypeIds.every(id => existing.activityTypeIds.includes(Number(id)))
                    && String(existing.projectTypeId ?? '') === x.task.projectTypeId
                    && String(existing.projectComponentId ?? '') === x.task.projectComponentId
                    && String(existing.workTaskId ?? '') === x.task.workTaskId
                    && Math.abs(Number(existing.hoursWorked) - parseFloat(x.task.hours)) < 0.001
                    && (existing.notes ?? '') === x.task.notes.trim()
                    && isoDateOnly(existing.date) === x.date
                if (same) continue
                await updateTimesheetEntry(tsId, x.task.serverId!, {
                    id: x.task.serverId!,
                    timesheetId: tsId,
                    projectId: Number(x.task.projectId),
                    activityTypeIds: x.task.activityTypeIds.map(Number),
                    projectTypeId: x.task.projectTypeId ? Number(x.task.projectTypeId) : null,
                    projectComponentId: x.task.projectComponentId ? Number(x.task.projectComponentId) : null,
                    workTaskId: x.task.workTaskId ? Number(x.task.workTaskId) : null,
                    date: x.date,
                    hoursWorked: parseFloat(x.task.hours),
                    notes: x.task.notes.trim() || null,
                })
            }

            if (mode === 'submit') {
                await submitTimesheet(tsId)
            }

            await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['timesheets'] }),
                queryClient.invalidateQueries({ queryKey: ['timesheets', 'mine'] }),
                queryClient.invalidateQueries({ queryKey: ['timesheet', tsId] }),
                queryClient.invalidateQueries({ queryKey: ['work-tasks'] }),
            ])

            // Reset cache key so the next effect run repopulates from fresh entries.
            lastLoadedKeyRef.current = ''
            setIsDirty(false)

            if (mode === 'submit') {
                uiStore.navigateToTimesheets()
            } else {
                setSnack('Draft saved')
            }
        } catch {
            setError('Failed to save timesheet. Please try again.')
        } finally {
            setPendingMode(null)
        }
    }

    // Take an undecided submission back so hours can be added — weekend work done
    // after a Friday submit is the usual reason. Resubmitting sends it through review.
    const canRecall = canRecallTimesheet(currentTs)
    const handleRecall = async () => {
        if (!currentTs) return
        setError('')
        setPendingMode('recall')
        try {
            await recallTimesheet(currentTs.id)
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['timesheets'] }),
                queryClient.invalidateQueries({ queryKey: ['timesheet', currentTs.id] }),
            ])
            lastLoadedKeyRef.current = ''
            setSnack('Timesheet recalled — add your hours and submit again')
        } catch (err) {
            const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message
            setError(message || 'Failed to recall the timesheet. Please try again.')
        } finally {
            setPendingMode(null)
        }
    }

    const isBusy = pendingMode !== null
    const showLoading = !!currentTs?.id && isLoadingDetail && !tsDetail

    // Register a navigation guard while the form is dirty so sidebar clicks and
    // other uiStore-driven navigation show the confirmation dialog instead of
    // discarding unsaved entries silently.
    useEffect(() => {
        if (!isDirty || !isEditable) {
            uiStore.setNavigationGuard(null)
            return
        }
        uiStore.setNavigationGuard((path) => {
            setPendingNavPath(path)
            return false
        })
        return () => uiStore.setNavigationGuard(null)
    }, [isDirty, isEditable, uiStore])

    // Guard browser refresh / tab close.
    useEffect(() => {
        const handleBeforeUnload = (e: BeforeUnloadEvent) => {
            if (isDirty && isEditable) {
                e.preventDefault()
                e.returnValue = ''
            }
        }
        window.addEventListener('beforeunload', handleBeforeUnload)
        return () => window.removeEventListener('beforeunload', handleBeforeUnload)
    }, [isDirty, isEditable])

    // Scroll today's card into view once the day list is fully rendered.
    useEffect(() => {
        if (showLoading) return
        if (hasScrolledToToday.current) return
        hasScrolledToToday.current = true
        const id = setTimeout(() => {
            const el = stackRef.current?.querySelector<HTMLElement>('[data-today]')
            el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }, 80)
        return () => clearTimeout(id)
    }, [showLoading])

    return (
        <Box sx={{ maxWidth: 960 }}>
            {/* Week navigation bar */}
            <Box sx={{
                bgcolor: 'background.paper',
                border: '1px solid', borderColor: 'divider',
                borderRadius: '10px',
                p: '14px 18px',
                mb: 1.75,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 1.5,
                flexWrap: 'wrap',
            }}>
                <Stack direction="row" alignItems="center" spacing={1.25}>
                    <NavBtn onClick={() => setWeekStart(addDays(weekStart, -7))} title="Previous week" disabled={isBusy}>
                        <ChevronLeftRoundedIcon sx={{ fontSize: 18 }} />
                    </NavBtn>
                    <Box>
                        <Typography sx={{ fontSize: 15, fontWeight: 600, color: 'text.primary' }}>
                            {formatWeekRange(weekStart)}
                        </Typography>
                        <Typography sx={{ fontSize: 11, color: 'text.secondary', mt: '1px' }}>
                            Monday – Friday · Submit by Friday 6pm
                        </Typography>
                    </Box>
                    <NavBtn onClick={() => setWeekStart(addDays(weekStart, 7))} title="Next week" disabled={isBusy}>
                        <ChevronRightRoundedIcon sx={{ fontSize: 18 }} />
                    </NavBtn>
                </Stack>

                <Stack direction="row" alignItems="center" spacing={1.75}>
                    <Stack direction="row" alignItems="center" spacing={1.25}>
                        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                            <Box component="strong" sx={{ color: 'text.primary', fontWeight: 700, fontSize: 14 }}>
                                {weekTotal.toFixed(1)}
                            </Box>
                            {' '}/ {formatHours(target.hours)} hrs
                        </Typography>
                        <Box sx={{ width: 100, height: 6, bgcolor: 'divider', borderRadius: 3, overflow: 'hidden' }}>
                            <Box sx={{
                                height: '100%',
                                width: `${progressPct}%`,
                                bgcolor: GREEN,
                                borderRadius: 3,
                                transition: 'width 0.25s',
                            }} />
                        </Box>
                    </Stack>
                    <Box sx={{
                        display: 'inline-flex', alignItems: 'center',
                        px: 1.1, py: '3px',
                        borderRadius: 20,
                        fontSize: 11, fontWeight: 500,
                        bgcolor: badge.bg, color: badge.color,
                    }}>
                        {badge.label}
                    </Box>
                </Stack>
            </Box>

            {showLoading ? (
                <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
                    <CircularProgress size={24} />
                </Box>
            ) : (
                <Stack ref={stackRef} spacing={1.25} sx={{ mb: 1.75 }}>
                    {dayDates.map((d, i) => {
                        const key = isoDate(d)
                        const bucket = buckets[key]
                        if (!bucket) return null
                        const isWeekend = i >= 5
                        const isToday = key === todayIso
                        const isFuture = key > todayIso
                        const leaveDay = leaveDays.get(key)
                        const onLeave = isLeaveLocked(key)
                        const locked = isFuture || onLeave
                        const dayTotal = bucket.tasks.reduce((s, t) => {
                            const h = parseFloat(t.hours)
                            return s + (isNaN(h) ? 0 : h)
                        }, 0)
                        const taskCount = bucket.tasks.filter((t) => {
                            const h = parseFloat(t.hours)
                            return !isNaN(h) && h > 0
                        }).length

                        const showBanner = isToday && attendanceActive && isEditable && attendanceToday?.checkInAt
                        const bannerSuffix = attendanceToday?.status === 'done'
                            ? `${formatElapsed(attendanceMinutes)} worked today`
                            : `${formatElapsed(attendanceMinutes)} so far`
                        return (
                            <DayCard
                                key={key}
                                dow={DOW[i]}
                                dom={d.getDate()}
                                dayName={FULL_DOW[i]}
                                isToday={isToday}
                                isWeekend={isWeekend}
                                isFuture={isFuture}
                                futureNote={isWeekend && isFuture ? weekendLockedNote(currentTs?.status) : undefined}
                                leaveDay={leaveDay}
                                isOpen={bucket.open && !locked}
                                tasks={bucket.tasks}
                                taskErrors={taskErrors}
                                dayTotal={dayTotal}
                                taskCount={taskCount}
                                activeProjects={activeProjects}
                                catalogues={catalogues}
                                shown={shown}
                                retainFrom={retainFrom}
                                taskOptions={taskOptions}
                                onToggle={() => { if (!locked) toggleDay(key) }}
                                onAddTask={() => addTask(key)}
                                onCopyToWeek={() => copyToRestOfWeek(key)}
                                copyTargetCount={isWeekend || locked ? 0 : copyTargets(key).length}
                                canCopy={bucket.tasks.some((t) => !!t.projectId)}
                                onRemoveTask={(taskId) => removeTask(key, taskId)}
                                onUpdateTask={(taskId, field, value) => updateTask(key, taskId, field, value)}
                                onUpdateTaskActivities={(taskId, ids) => updateTaskActivities(key, taskId, ids)}
                                disabled={isBusy || !isEditable || locked}
                                readOnly={!isEditable || locked}
                                banner={showBanner ? (
                                    <AutoFillBanner
                                        text={`Hours from your check-in at ${formatTime12(attendanceToday!.checkInAt!)} — ${bannerSuffix}.`}
                                        onAutoFill={autoFillToday}
                                    />
                                ) : undefined}
                            />
                        )
                    })}
                </Stack>
            )}

            {/* Footer */}
            <Box sx={{
                // Pinned to the bottom of the viewport so the running total stays in
                // view while entries are added, without scrolling back up.
                position: 'sticky',
                bottom: 0,
                zIndex: 5,
                boxShadow: '0 -4px 12px rgba(0,0,0,0.08)',
                bgcolor: 'background.paper',
                border: '1px solid', borderColor: 'divider',
                borderRadius: '10px',
                p: '16px 20px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 1.75,
                flexWrap: 'wrap',
            }}>
                <Stack direction="row" spacing={3.25} flexWrap="wrap">
                    <FooterStat label="Total this week" value={`${weekTotal.toFixed(1)} hrs`} />
                    <FooterStat label="Days logged" value={`${daysLogged} / ${target.days}`} valueColor={'text.secondary'} />
                    <FooterStat
                        label="Remaining"
                        value={`${remaining.toFixed(1)} hrs`}
                        valueColor={remaining > 0 ? AMBER : 'text.primary'}
                    />
                    <FooterStat label="Target" value={`${formatHours(target.hours)} hrs`} valueColor={'text.secondary'} />
                </Stack>
                {isEditable && (
                    <Stack direction="row" spacing={1}>
                        <Button
                            variant="outlined"
                            onClick={() => void handleSave('draft')}
                            disabled={isBusy}
                            startIcon={pendingMode === 'draft' ? <CircularProgress size={14} color="inherit" /> : null}
                            sx={{
                                textTransform: 'none',
                                fontSize: 13,
                                borderColor: 'divider',
                                color: 'text.secondary',
                                bgcolor: 'transparent',
                                '&:hover': { bgcolor: 'action.hover', borderColor: 'divider' },
                            }}
                        >
                            {pendingMode === 'draft' ? 'Saving…' : 'Save draft'}
                        </Button>
                        <Button
                            variant="contained"
                            onClick={() => setShowSubmitConfirm(true)}
                            disabled={isBusy}
                            startIcon={pendingMode === 'submit' ? <CircularProgress size={14} color="inherit" /> : null}
                            sx={{
                                textTransform: 'none',
                                fontSize: 13,
                                bgcolor: BLUE,
                                '&:hover': { bgcolor: 'primary.dark' },
                                boxShadow: 'none',
                            }}
                        >
                            {pendingMode === 'submit'
                                ? 'Submitting…'
                                : status === 'Rejected'
                                    ? 'Resubmit'
                                    : 'Submit for approval'}
                        </Button>
                    </Stack>
                )}
                {!isEditable && canRecall && (
                    <Button
                        variant="outlined"
                        onClick={() => void handleRecall()}
                        disabled={isBusy}
                        startIcon={pendingMode === 'recall' ? <CircularProgress size={14} color="inherit" /> : null}
                        title="Take the timesheet back from review to add hours, e.g. weekend work, then submit it again"
                        sx={{ textTransform: 'none', fontSize: 13 }}
                    >
                        {pendingMode === 'recall' ? 'Recalling…' : 'Recall to add hours'}
                    </Button>
                )}
            </Box>

            {error &&<Alert severity="error" sx={{ mt: 1.5, fontSize: 13 }}>{error}</Alert>}

            <Stack direction="row" alignItems="center" spacing={0.75} sx={{ mt: 1.25, px: 0.5 }}>
                <Typography sx={{ fontSize: 14, lineHeight: 1 }}>💡</Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                    Click a day to expand it. Add entries as you go — saving updates this week's timesheet without creating a new one.
                </Typography>
            </Stack>

            <Snackbar
                open={!!snack}
                autoHideDuration={2200}
                onClose={() => setSnack('')}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            >
                <Alert severity="success" variant="filled" onClose={() => setSnack('')} sx={{ fontSize: 13 }}>
                    {snack}
                </Alert>
            </Snackbar>

            <Dialog open={showSubmitConfirm} onClose={() => setShowSubmitConfirm(false)}>
                <DialogTitle>Submit timesheet?</DialogTitle>
                <DialogContent>
                    <DialogContentText>
                        Are you sure you want to submit your timesheet for this week? Once submitted it will be sent for approval and you won't be able to edit it.
                    </DialogContentText>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setShowSubmitConfirm(false)}>Cancel</Button>
                    <Button
                        onClick={() => {
                            setShowSubmitConfirm(false)
                            void handleSave('submit')
                        }}
                        variant="contained"
                        sx={{ textTransform: 'none' }}
                    >
                        Yes, submit
                    </Button>
                </DialogActions>
            </Dialog>

            <Dialog open={pendingNavPath !== null} onClose={() => setPendingNavPath(null)}>
                <DialogTitle>Leave page?</DialogTitle>
                <DialogContent>
                    <DialogContentText>
                        You have unsaved timesheet entries. If you leave now, your changes will be lost.
                    </DialogContentText>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setPendingNavPath(null)}>Stay</Button>
                    <Button
                        onClick={() => {
                            const path = pendingNavPath!
                            setPendingNavPath(null)
                            setIsDirty(false)
                            uiStore.goUnguarded(path)
                        }}
                        color="error"
                        variant="contained"
                    >
                        Leave
                    </Button>
                </DialogActions>
            </Dialog>
        </Box>
    )
}

function NavBtn({
    onClick,
    title,
    disabled,
    children,
}: {
    onClick: () => void
    title: string
    disabled?: boolean
    children: React.ReactNode
}) {
    return (
        <Tooltip title={title}>
            <Box
                component="button"
                onClick={onClick}
                disabled={disabled}
                sx={{
                    width: 30, height: 30,
                    border: '1px solid', borderColor: 'divider',
                    borderRadius: '6px',
                    bgcolor: 'background.paper',
                    cursor: disabled ? 'not-allowed' : 'pointer',
                    color: 'text.primary',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    p: 0,
                    opacity: disabled ? 0.55 : 1,
                    '&:hover': { bgcolor: disabled ? '#fff' : 'action.hover' },
                }}
            >
                {children}
            </Box>
        </Tooltip>
    )
}

function FooterStat({
    label,
    value,
    valueColor,
}: {
    label: string
    value: string
    valueColor?: string
}) {
    return (
        <Box>
            <Typography sx={{
                fontSize: 11, color: 'text.secondary',
                textTransform: 'uppercase', letterSpacing: '0.05em', mb: '2px',
            }}>
                {label}
            </Typography>
            <Typography sx={{ fontSize: 20, fontWeight: 700, color: valueColor ?? 'text.primary', lineHeight: 1 }}>
                {value}
            </Typography>
        </Box>
    )
}

type DayCardProps = {
    dow: string
    dom: number
    dayName: string
    isToday: boolean
    isWeekend: boolean
    isFuture: boolean
    /** Replaces "Locked · future date" — a weekend day says how weekend work gets logged. */
    futureNote?: string
    /** Approved leave on this day; a full day locks the card like a future date. */
    leaveDay?: LeaveDay
    isOpen: boolean
    tasks: Task[]
    taskErrors: Record<string, TimesheetTaskFieldErrors>
    dayTotal: number
    taskCount: number
    activeProjects: Project[]
    catalogues: NarrowingCatalogues
    shown: NarrowingColumns
    /** The unfiltered catalogues, to name a stored value the project no longer offers. */
    retainFrom: NarrowingCatalogues
    taskOptions: TimesheetTaskOption[]
    onToggle: () => void
    onAddTask: () => void
    onCopyToWeek: () => void
    copyTargetCount: number
    canCopy: boolean
    onRemoveTask: (taskId: string) => void
    onUpdateTask: (taskId: string, field: keyof Omit<Task, '_id' | 'serverId'>, value: string) => void
    onUpdateTaskActivities: (taskId: string, ids: string[]) => void
    disabled: boolean
    readOnly: boolean
    banner?: React.ReactNode
}

function AutoFillBanner({ text, onAutoFill }: { text: string; onAutoFill: () => void }) {
    return (
        <Box sx={{
            bgcolor: softBg('info'),
            border: '1px solid',
            borderColor: 'info.main',
            borderRadius: '6px',
            p: '8px 12px',
            mb: 1.25,
            display: 'flex', alignItems: 'center',
            gap: 1,
            fontSize: 12, color: 'info.dark',
        }}>
            <Box sx={{
                bgcolor: softBg('info'), color: 'info.dark',
                px: '7px', py: '2px',
                borderRadius: 10,
                fontSize: 10, fontWeight: 600,
                letterSpacing: '0.04em',
            }}>
                AUTO
            </Box>
            <Box sx={{ flex: 1 }}>{text}</Box>
            <Button
                onClick={onAutoFill}
                size="small"
                sx={{
                    textTransform: 'none',
                    fontSize: 11,
                    fontWeight: 600,
                    color: 'info.dark',
                    bgcolor: 'background.paper',
                    border: '1px solid',
                    borderColor: 'info.main',
                    px: 1.25, py: 0.5,
                    minWidth: 'unset',
                    '&:hover': { bgcolor: softBg('info'), borderColor: 'info.main' },
                }}
            >
                Auto-fill
            </Button>
        </Box>
    )
}

function DayCard({
    dow, dom, dayName, isToday, isWeekend, isFuture, futureNote, leaveDay, isOpen,
    tasks, taskErrors, dayTotal, taskCount,
    activeProjects,
    catalogues,
    shown,
    retainFrom,
    taskOptions,
    onToggle, onAddTask, onCopyToWeek, copyTargetCount, canCopy, onRemoveTask, onUpdateTask, onUpdateTaskActivities,
    disabled, readOnly, banner,
}: DayCardProps) {
    const grid = taskGrid(shown)
    const headers = taskHeaders(shown)
    const hasEntries = dayTotal > 0
    const onLeave = leaveDay?.halfDay === null
    // Locked: nothing to log, so not worth expanding — a future date or a full day of leave.
    const locked = isFuture || onLeave
    const isEmptyWeekday = !isWeekend && !locked && dayTotal === 0

    const leftAccent = hasEntries ? GREEN : isEmptyWeekday ? AMBER : null
    const metaText = onLeave
        ? `Locked · ${describeLeaveDay(leaveDay!)}`
        : isFuture
        ? (futureNote ?? 'Locked · future date')
        : leaveDay && taskCount === 0
            ? describeLeaveDay(leaveDay)
        : isWeekend
            ? 'Weekend · optional'
            : taskCount === 0 ? 'Nothing logged yet'
                : taskCount === 1 ? '1 entry' : `${taskCount} entries`
    const metaColor = isEmptyWeekday ? 'warning.dark' : 'text.secondary'

    return (
        <Box
            data-today={isToday || undefined}
            sx={{
                bgcolor: locked || isWeekend ? 'action.hover' : 'background.paper',
                border: '1px solid',
                borderColor: isToday ? 'primary.main' : 'divider',
                borderLeftWidth: leftAccent ? 3 : 1,
                borderLeftColor: leftAccent ?? (isToday ? 'primary.main' : 'divider'),
                borderRadius: '10px',
                overflow: 'hidden',
                transition: 'border-color 0.15s',
            }}>
            <Box
                onClick={locked ? undefined : onToggle}
                sx={{
                    p: '12px 16px',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    cursor: locked ? 'not-allowed' : 'pointer',
                    userSelect: 'none',
                    '&:hover': locked ? {} : { bgcolor: 'action.hover' },
                }}
            >
                <Stack direction="row" alignItems="center" spacing={1.75}>
                    <Box sx={{
                        width: 44, height: 44, borderRadius: '8px',
                        bgcolor: isToday ? 'primary.main' : 'action.hover',
                        opacity: (isWeekend || locked) && !isToday ? 0.7 : 1,
                        display: 'flex', flexDirection: 'column',
                        alignItems: 'center', justifyContent: 'center',
                        flexShrink: 0,
                    }}>
                        <Typography sx={{
                            fontSize: 10, fontWeight: 600,
                            color: isToday ? '#fff' : 'text.secondary',
                            textTransform: 'uppercase', letterSpacing: '0.05em',
                            lineHeight: 1,
                        }}>
                            {dow}
                        </Typography>
                        <Typography sx={{
                            fontSize: 16, fontWeight: 700,
                            color: isToday ? '#fff' : 'text.primary',
                            lineHeight: 1.1, mt: '2px',
                        }}>
                            {dom}
                        </Typography>
                    </Box>
                    <Box>
                        <Stack direction="row" alignItems="center" spacing={0.75}>
                            <Typography sx={{
                                fontSize: 13, fontWeight: 600,
                                color: (isWeekend || locked) ? 'text.disabled' : 'text.primary',
                            }}>
                                {dayName}
                            </Typography>
                            {isToday && (
                                <Box sx={{
                                    bgcolor: softBg('info'), color: 'info.dark',
                                    fontSize: 10, fontWeight: 500,
                                    px: 0.75, py: '1px',
                                    borderRadius: 10,
                                }}>
                                    Today
                                </Box>
                            )}
                        </Stack>
                        <Typography sx={{ fontSize: 11, color: metaColor, mt: '2px' }}>
                            {metaText}
                        </Typography>
                    </Box>
                </Stack>
                <Stack direction="row" alignItems="center" spacing={1.5}>
                    <Typography sx={{
                        fontSize: 15,
                        fontWeight: dayTotal === 0 ? 500 : 700,
                        color: dayTotal === 0 ? 'text.disabled' : 'text.primary',
                    }}>
                        {formatHours(dayTotal)} hrs
                    </Typography>
                    {locked ? (
                        <LockRoundedIcon sx={{ fontSize: 16, color: 'text.disabled' }} />
                    ) : (
                        <ExpandMoreRoundedIcon sx={{
                            fontSize: 18,
                            color: 'text.disabled',
                            transition: 'transform 0.2s',
                            transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                        }} />
                    )}
                </Stack>
            </Box>

            {isOpen && (
                <Box sx={{ px: 2, pb: 2, borderTop: '1px solid', borderTopColor: 'divider' }}>
                    {banner && <Box sx={{ pt: 1.25 }}>{banner}</Box>}

                    <Stack spacing={1.25} sx={{ pt: 1.5 }}>
                        {tasks.map((t) => {
                            const err = taskErrors[t._id]
                            const project = activeProjects.find((p) => String(p.id) === t.projectId)
                            const options = narrowingOptions(project, catalogues)
                            // A stored value the project no longer offers still reads, but cannot be picked again.
                            const keptType = retainedOption(options.types, t.projectTypeId, retainFrom.types)
                            const keptComponent = retainedOption(options.components, t.projectComponentId, retainFrom.components)
                            const keptActivities = t.activityTypeIds
                                .filter(id => !options.activities.some(a => String(a.id) === id))
                                .map(id => retainFrom.activities.find(a => String(a.id) === id))
                                .filter((a): a is NonNullable<typeof a> => a != null)
                            // The type narrows the Project picker only when somebody chose it. A type filled in
                            // for the current project, or one the sheet never shows, must not hide the projects
                            // they could switch to — there would be nothing on screen to clear it with.
                            const typeChosen = shown.type && !!t.projectTypeId && !isLockedToSingle(options.types, t.projectTypeId)
                            const projectOptions = projectOptionsFor(typeChosen ? t.projectTypeId : '', activeProjects)
                            // A stored type the project does not carry would otherwise drop the row's own
                            // project out of that narrowed list.
                            const keptProject = retainedOption(projectOptions, t.projectId, activeProjects)
                            // An approved project decides the row's project, and its type when it names one
                            // the project still carries: both read as set, not as choices. Clearing the
                            // approved project hands them back.
                            const taskProjectId = t.workTaskId ? projectIdForTask(t.workTaskId, taskOptions) : null
                            const taskTypeId = t.workTaskId ? projectTypeIdForTask(t.workTaskId, taskOptions) : null
                            const projectLockedByTask = !!taskProjectId && taskProjectId === t.projectId
                            const typeLockedByTask = projectLockedByTask && !!taskTypeId && taskTypeId === t.projectTypeId
                            return (
                            <Box key={t._id} data-testid="entry-row" sx={{
                                p: TASK_CARD_PAD,
                                borderRadius: '10px',
                                border: '1px solid',
                                borderColor: 'divider',
                                bgcolor: 'background.default',
                                transition: 'border-color 0.15s',
                                '&:hover': { borderColor: disabled ? 'divider' : 'text.disabled' },
                            }}>
                                {/* Optional, and set apart from the grid below: only for hours spent on an
                                    approved project (a Tasks-page task). Picking one fills in the project. */}
                                <Stack
                                    direction={{ xs: 'column', sm: 'row' }}
                                    alignItems={{ xs: 'stretch', sm: 'center' }}
                                    spacing={{ xs: 0.75, sm: 1.5 }}
                                    sx={{
                                        pb: 1.25, mb: 1.25,
                                        borderBottom: '1px dashed', borderBottomColor: 'divider',
                                    }}
                                >
                                    <Typography
                                        sx={{ ...TASK_CAPTION_SX, flexShrink: 0 }}
                                        title="Optional. Picking one fills in the project."
                                    >
                                        Approved project <Box component="span" sx={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, color: 'text.disabled' }}>(optional)</Box>
                                    </Typography>
                                    <Select
                                        size="small"
                                        displayEmpty
                                        value={t.workTaskId}
                                        onChange={(e) => onUpdateTask(t._id, 'workTaskId', e.target.value)}
                                        disabled={disabled}
                                        startAdornment={
                                            <TaskAltRoundedIcon sx={{
                                                fontSize: 17, mr: 0.75,
                                                color: t.workTaskId ? 'primary.main' : 'text.disabled',
                                            }} />
                                        }
                                        sx={{
                                            ...TASK_FIELD_SX,
                                            width: { xs: '100%', sm: 'min(420px, 100%)' },
                                            '& .MuiSelect-select': { ...TASK_FIELD_SX['& .MuiSelect-select'], pl: 0 },
                                        }}
                                        inputProps={{ 'aria-label': 'Approved project' }}
                                        renderValue={(value) => {
                                            const o = taskOptions.find((x) => String(x.id) === value)
                                            return o
                                                ? taskOptionLabel(o)
                                                : <Box component="span" sx={{ color: 'text.disabled', fontStyle: 'italic' }}>Select approved project…</Box>
                                        }}
                                        // The field truncates; the full name is a hover away.
                                        SelectDisplayProps={{
                                            title: (() => {
                                                const o = taskOptions.find((x) => String(x.id) === t.workTaskId)
                                                return o ? `Approved project: ${taskOptionLabel(o)}` : 'Approved project (optional)'
                                            })(),
                                        }}
                                    >
                                        <MenuItem value="">
                                            <Box component="em" sx={{ color: 'text.disabled' }}>No approved project</Box>
                                        </MenuItem>
                                        {/* A task closed since, or no longer the owner's, still shows as the row's value, but cannot be picked again. */}
                                        {taskOptionsForRow(taskOptions, t.workTaskId).map((o) => (
                                            <MenuItem key={o.id} value={String(o.id)} disabled={!isPickable(o)}>
                                                {taskOptionLabel(o)}
                                            </MenuItem>
                                        ))}
                                    </Select>
                                </Stack>
                                <Box data-testid="entry-captions" sx={{
                                    display: 'grid',
                                    gridTemplateColumns: grid,
                                    gap: 1.5,
                                    mb: 0.75,
                                }}>
                                    {headers.map((h, i) => (
                                        <Typography key={i} sx={{ ...TASK_CAPTION_SX, textAlign: h.align ?? 'left' }}>
                                            {h.label}
                                        </Typography>
                                    ))}
                                </Box>
                                <Box sx={{
                                    display: 'grid',
                                    gridTemplateColumns: grid,
                                    gap: 1.5,
                                    alignItems: 'center',
                                }}>
                                <Select
                                    size="small"
                                    displayEmpty
                                    error={!!err?.projectId}
                                    value={t.projectId}
                                    onChange={(e) => onUpdateTask(t._id, 'projectId', e.target.value)}
                                    disabled={disabled || projectLockedByTask}
                                    sx={TASK_FIELD_SX}
                                    inputProps={{ 'aria-label': 'Project' }}
                                    SelectDisplayProps={{ title: project?.name }}
                                >
                                    <MenuItem value="" disabled>
                                        <Box component="em" sx={{ color: 'text.disabled' }}>Select project…</Box>
                                    </MenuItem>
                                    {projectOptions.map((p) => (
                                        <MenuItem key={p.id} value={String(p.id)}>
                                            {p.name}
                                        </MenuItem>
                                    ))}
                                    {keptProject && (
                                        <MenuItem value={String(keptProject.id)} disabled>{keptProject.name}</MenuItem>
                                    )}
                                </Select>
                                {shown.type && (
                                <Select
                                    size="small"
                                    displayEmpty
                                    value={t.projectTypeId}
                                    onChange={(e) => onUpdateTask(t._id, 'projectTypeId', e.target.value)}
                                    disabled={disabled || typeLockedByTask || isLockedToSingle(options.types, t.projectTypeId)}
                                    sx={TASK_FIELD_SX}
                                    inputProps={{ 'aria-label': 'Type' }}
                                >
                                    <MenuItem value="">
                                        <Box component="em" sx={{ color: 'text.disabled' }}>Any type…</Box>
                                    </MenuItem>
                                    {options.types.map((pt) => (
                                        <MenuItem key={pt.id} value={String(pt.id)}>
                                            {pt.icon ? `${pt.icon} ${pt.name}` : pt.name}
                                        </MenuItem>
                                    ))}
                                    {keptType && (
                                        <MenuItem value={String(keptType.id)} disabled>
                                            {keptType.icon ? `${keptType.icon} ${keptType.name}` : keptType.name}
                                        </MenuItem>
                                    )}
                                </Select>
                                )}
                                {shown.component && (
                                <Select
                                    size="small"
                                    displayEmpty
                                    value={t.projectComponentId}
                                    onChange={(e) => onUpdateTask(t._id, 'projectComponentId', e.target.value)}
                                    disabled={disabled || isLockedToSingle(options.components, t.projectComponentId)}
                                    sx={TASK_FIELD_SX}
                                    inputProps={{ 'aria-label': 'Component' }}
                                >
                                    <MenuItem value="">
                                        <Box component="em" sx={{ color: 'text.disabled' }}>Component…</Box>
                                    </MenuItem>
                                    {options.components.map((c) => (
                                        <MenuItem key={c.id} value={String(c.id)}>
                                            {c.icon ? `${c.icon} ${c.name}` : c.name}
                                        </MenuItem>
                                    ))}
                                    {keptComponent && (
                                        <MenuItem value={String(keptComponent.id)} disabled>
                                            {keptComponent.icon ? `${keptComponent.icon} ${keptComponent.name}` : keptComponent.name}
                                        </MenuItem>
                                    )}
                                </Select>
                                )}
                                {shown.activity && (
                                <Select
                                    multiple
                                    size="small"
                                    displayEmpty
                                    value={t.activityTypeIds}
                                    onChange={(e) => onUpdateTaskActivities(t._id, e.target.value as string[])}
                                    disabled={disabled}
                                    renderValue={(selected) => {
                                        const ids = selected as string[]
                                        if (ids.length === 0) return <Box component="em" sx={{ color: 'text.disabled' }}>Activity…</Box>
                                        const all = [...options.activities, ...keptActivities]
                                        const label = (id: string) => { const a = all.find(x => String(x.id) === id); return a?.icon ? `${a.icon} ${a.name}` : (a?.name ?? id) }
                                        // Chips, as the other multi-selects use. The field is narrow, so the first
                                        // activity shows and the rest are a "+N" chip; the full list is on hover.
                                        return (
                                            <Stack direction="row" spacing={0.5} alignItems="center" sx={{ minWidth: 0 }}>
                                                <Chip size="small" label={label(ids[0])} sx={{ minWidth: 0, maxWidth: '100%' }} />
                                                {ids.length > 1 && <Chip size="small" label={`+${ids.length - 1}`} />}
                                            </Stack>
                                        )
                                    }}
                                    SelectDisplayProps={{ title: t.activityTypeIds.map((id) => [...options.activities, ...keptActivities].find((x) => String(x.id) === id)?.name ?? id).join(', ') }}
                                    sx={TASK_FIELD_SX}
                                    inputProps={{ 'aria-label': 'Activity' }}
                                >
                                    {options.activities.map((a) => (
                                        <MenuItem key={a.id} value={String(a.id)}>
                                            {a.icon ? `${a.icon} ${a.name}` : a.name}
                                        </MenuItem>
                                    ))}
                                    {keptActivities.map((a) => (
                                        <MenuItem key={a.id} value={String(a.id)} disabled>
                                            {a.icon ? `${a.icon} ${a.name}` : a.name}
                                        </MenuItem>
                                    ))}
                                </Select>
                                )}
                                <TextField
                                    type="number"
                                    size="small"
                                    error={!!err?.hours}
                                    value={t.hours}
                                    onChange={(e) => onUpdateTask(t._id, 'hours', e.target.value)}
                                    placeholder="0"
                                    inputProps={{
                                        // "any": the browser must not flag 0.15 as off-step.
                                        step: 'any', min: 0, max: 24,
                                        style: { textAlign: 'center', fontWeight: 700, fontSize: 14 },
                                    }}
                                    disabled={disabled}
                                    sx={{
                                        ...TASK_TEXTFIELD_SX,
                                        // Centred figures read better without the spinner crowding them.
                                        '& input[type=number]': { MozAppearance: 'textfield' },
                                        '& input::-webkit-outer-spin-button, & input::-webkit-inner-spin-button': {
                                            WebkitAppearance: 'none', margin: 0,
                                        },
                                    }}
                                />
                                <Box
                                    component="button"
                                    onClick={() => onRemoveTask(t._id)}
                                    disabled={disabled}
                                    title="Remove"
                                    sx={{
                                        width: 42, height: 42,
                                        borderRadius: '8px',
                                        // Matches the fields beside it — a transparent
                                        // button reads as a hole in the tinted card.
                                        bgcolor: 'background.paper',
                                        border: '1px solid', borderColor: 'divider',
                                        color: 'text.disabled',
                                        cursor: disabled ? 'not-allowed' : 'pointer',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                                        p: 0,
                                        transition: 'background-color 0.15s, color 0.15s, border-color 0.15s',
                                        '&:hover': disabled ? {} : {
                                            bgcolor: softBg('error'),
                                            color: 'error.dark',
                                            borderColor: 'error.main',
                                        },
                                    }}
                                >
                                    <CloseRoundedIcon sx={{ fontSize: 17 }} />
                                </Box>
                                </Box>
                                <TextField
                                    fullWidth
                                    size="small"
                                    value={t.notes}
                                    onChange={(e) => onUpdateTask(t._id, 'notes', e.target.value)}
                                    placeholder="What did you work on? (required)"
                                    disabled={disabled}
                                    error={!!err?.notes}
                                    multiline
                                    minRows={1}
                                    maxRows={12}
                                    inputProps={{ 'aria-label': 'Description / notes', maxLength: NOTES_MAX_LENGTH }}
                                    sx={{ ...NOTES_TEXTFIELD_SX, mt: 1.25 }}
                                />
                                {t.notes.length >= NOTES_MAX_LENGTH - 500 && (
                                    <Typography sx={{ fontSize: 11.5, color: t.notes.length >= NOTES_MAX_LENGTH ? 'error.main' : 'text.secondary', mt: '4px', textAlign: 'right' }}>
                                        {t.notes.length}/{NOTES_MAX_LENGTH}
                                    </Typography>
                                )}
                                {err && (err.projectId || err.hours || err.notes) && (
                                    <Typography sx={{ fontSize: 11.5, color: 'error.main', mt: '8px' }}>
                                        {[err.projectId, err.hours, err.notes].filter(Boolean).join(' · ')}
                                    </Typography>
                                )}
                            </Box>
                            )
                        })}
                    </Stack>

                    {!readOnly && (
                        <Stack direction="row" spacing={1.5} sx={{ mt: 1.5 }}>
                            <Button
                                onClick={onAddTask}
                                disabled={disabled}
                                sx={{
                                    flex: 1,
                                    px: 1.5, height: 42,
                                    fontSize: 13, fontWeight: 600,
                                    textTransform: 'none',
                                    color: BLUE,
                                    bgcolor: 'transparent',
                                    border: '1px dashed',
                                    borderColor: 'primary.main',
                                    borderRadius: '8px',
                                    '&:hover': {
                                        bgcolor: softBg('primary'),
                                        borderStyle: 'solid',
                                        borderColor: 'primary.main',
                                    },
                                }}
                            >
                                + Add entry
                            </Button>
                            {!isWeekend && (
                                <Tooltip title={
                                    !canCopy
                                        ? 'Pick a project on this day first'
                                        : copyTargetCount === 0
                                            ? 'No later open days left to fill'
                                            : 'Fills the project and activity into the remaining empty days — hours and notes stay blank'
                                }>
                                    <Box component="span" sx={{ display: 'inline-flex' }}>
                                        <Button
                                            onClick={onCopyToWeek}
                                            disabled={disabled || !canCopy || copyTargetCount === 0}
                                            startIcon={<ContentCopyRoundedIcon sx={{ fontSize: 15 }} />}
                                            sx={{
                                                px: 2, height: 42,
                                                fontSize: 13, fontWeight: 500,
                                                whiteSpace: 'nowrap',
                                                textTransform: 'none',
                                                color: 'text.secondary',
                                                bgcolor: 'transparent',
                                                border: '1px solid',
                                                borderColor: 'divider',
                                                borderRadius: '8px',
                                                '&:hover': { bgcolor: 'action.hover', borderColor: 'divider' },
                                            }}
                                        >
                                            Copy to rest of week
                                        </Button>
                                    </Box>
                                </Tooltip>
                            )}
                        </Stack>
                    )}

                    {/* Day total at the bottom, so it is visible next to Add entry */}
                    <Stack
                        direction="row"
                        justifyContent="flex-end"
                        alignItems="baseline"
                        spacing={1}
                        sx={{ mt: 1.5, px: 0.5 }}
                    >
                        <Typography sx={{
                            fontSize: 11, color: 'text.secondary',
                            textTransform: 'uppercase', letterSpacing: '0.05em',
                        }}>
                            Day total
                        </Typography>
                        <Typography sx={{ fontSize: 16, fontWeight: 700 }}>
                            {formatHours(dayTotal)} hrs
                        </Typography>
                    </Stack>
                </Box>
            )}
        </Box>
    )
}

// Up to two decimals (0.25 stays 0.25), at least one (3 reads 3.0).
function formatHours(h: number): string {
    const r = Math.round(h * 100) / 100
    return Number.isInteger(r * 10) ? r.toFixed(1) : r.toFixed(2)
}
