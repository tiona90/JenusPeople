import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { observer } from 'mobx-react-lite'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Divider from '@mui/material/Divider'
import MenuItem from '@mui/material/MenuItem'
import Paper from '@mui/material/Paper'
import Select from '@mui/material/Select'
import Stack from '@mui/material/Stack'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { approveTimesheet, getDepartments, getEmployeeProfiles, getTimesheet, getTimesheets, getTimesheetStatusHistories, rejectTimesheet } from '../../lib/api'
import type { TimesheetStatus, TimesheetStatusHistory, UserInfo } from '../../lib/types'
import type { Timesheet } from '../../lib/types/timesheet'
import { softBg, type SemanticPalette, type SxColor } from '../../lib/theme-tokens'
import { isAdministrator } from '../../lib/roles'
import { currentReviewNote, isCancelledApproval, latestCommentByTimesheet, reviewNoteLabel } from '../../lib/timesheet-review-note'
import FactCheckRoundedIcon from '@mui/icons-material/FactCheckRounded'
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded'
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded'
import ScheduleRoundedIcon from '@mui/icons-material/ScheduleRounded'
import { StatCard, StatGrid } from '../ui/StatCard'
import StatusFilter from '../ui/StatusFilter'
import { EmptyQueue, Initials } from '../ui/ReviewQueue'
import { exactDateTime, relativeDayLabel, ROW_BTN } from '../../lib/review-queue'
import MismatchChip from './MismatchChip'
import TimesheetDailyBreakdown from './TimesheetDailyBreakdown'
import { useTimesheetCsvExport } from './use-timesheet-csv-export'


const STATUS_COLORS: Record<string, { bg: SxColor; color: string }> = {
    Draft:       { bg: softBg('info'), color: 'info.dark' },
    Submitted:   { bg: softBg('warning'), color: 'warning.dark' },
    Approved:    { bg: softBg('success'), color: 'success.dark' },
    Rejected:    { bg: softBg('error'), color: 'error.dark' },
    Resubmitted: { bg: '#F3E8FF', color: '#6D28D9' },
}

function StatusBadge({ status }: { status: string }) {
    const s = STATUS_COLORS[status] ?? { bg: 'divider', color: 'text.secondary' }
    return (
        <Box
            component="span"
            sx={{
                display: 'inline-flex',
                alignItems: 'center',
                px: 1.25,
                py: 0.35,
                borderRadius: '20px',
                fontSize: 11,
                fontWeight: 500,
                bgcolor: s.bg,
                color: s.color,
                whiteSpace: 'nowrap',
            }}
        >
            {status}
        </Box>
    )
}

function DeptBadge({ dept }: { dept: string }) {
    return (
        <Box
            component="span"
            sx={{
                display: 'inline-block',
                bgcolor: softBg('info'),
                color: 'info.dark',
                borderRadius: '4px',
                px: 1,
                py: 0.25,
                fontSize: 11,
                fontWeight: 500,
            }}
        >
            {dept}
        </Box>
    )
}

/**
 * A reviewer's reason, worded by what it did: "Approval cancelled by Helen HR" in
 * amber (the sheet is back for review), "Rejected by Mark Manager" in red. Compact
 * under the row's name; full-width at the top of the View dialog.
 */
function ReviewNote({ note, compact = false }: { note: TimesheetStatusHistory; compact?: boolean }) {
    const tone: SemanticPalette = isCancelledApproval(note) ? 'warning' : 'error'
    return (
        <Box sx={compact
            ? { mt: '4px', fontSize: 12, color: `${tone}.dark`, fontWeight: 400 }
            : {
                p: '10px 12px', borderRadius: '6px', fontSize: 13,
                bgcolor: softBg(tone), color: `${tone}.dark`, borderLeft: '3px solid', borderLeftColor: `${tone}.main`,
            }}
        >
            <Box component="span" sx={{ fontWeight: 600 }}>{reviewNoteLabel(note)}</Box>
            {compact ? ': ' : ' — '}
            <Box component="span" sx={{ fontStyle: 'italic' }}>&ldquo;{note.comment}&rdquo;</Box>
        </Box>
    )
}

function formatPeriod(start: string, end: string) {
    const s = new Date(start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    const e = new Date(end).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    return `${s} – ${e}`
}

type StatusTab = 'all' | 'pending' | 'approved' | 'rejected'

const EMPTY: Record<StatusTab, { title: string; body: string }> = {
    pending: { title: 'All caught up', body: 'No timesheets are waiting for your review.' },
    approved: { title: 'No approved timesheets', body: 'Timesheets you approve will be listed here.' },
    rejected: { title: 'No rejected timesheets', body: 'Timesheets sent back for changes will be listed here.' },
    all: { title: 'No timesheets yet', body: 'Your team’s timesheets will appear here once submitted.' },
}

function inTab(t: Timesheet, tab: StatusTab) {
    if (tab === 'pending') return t.status === 'Submitted' || t.status === 'Resubmitted'
    if (tab === 'approved') return t.status === 'Approved'
    if (tab === 'rejected') return t.status === 'Rejected'
    return true
}

const TAB_LABEL: Record<StatusTab, string> = {
    pending: 'Pending',
    approved: 'Approved',
    rejected: 'Rejected',
    all: 'All',
}


const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']

/** Monday to Friday at a glance: one bar per day, an empty day a flat stub. */
function WeekBars({ hours }: { hours?: number[] }) {
    if (!hours || hours.length === 0) return null
    const days = hours.slice(0, 5)
    const max = Math.max(8, ...days)
    const label = days.map((h, i) => `${WEEKDAYS[i]} ${Number(h).toFixed(1)}h`).join(' · ')
    return (
        <Box title={label} aria-label={label} sx={{ display: 'flex', alignItems: 'flex-end', gap: '3px', height: 18 }}>
            {days.map((h, i) => (
                <Box key={i} sx={{
                    width: 5,
                    height: h > 0 ? `${Math.max(18 * (h / max), 3)}px` : '2px',
                    borderRadius: '1px',
                    bgcolor: h > 0 ? 'primary.main' : 'divider',
                    opacity: h > 0 ? 0.85 : 1,
                }} />
            ))}
        </Box>
    )
}

/* "Week of 30 Nov – 4 Dec 2026", from the sheet's Monday. Timesheet dates are calendar
   dates with no zone, so the key is the first ten characters and the Date is built at
   local midnight — never read back through toISOString. */
function weekLabel(mondayIso: string): string {
    const [y, m, d] = mondayIso.split('-').map(Number)
    const start = new Date(y, m - 1, d)
    const end = new Date(y, m - 1, d + 4)
    const fmt = (x: Date) => x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    return `Week of ${fmt(start)} – ${fmt(end)} ${end.getFullYear()}`
}

const FILTER_SX = {
    fontSize: 12,
    '& .MuiSelect-select': { py: '5px', px: '10px' },
    '& fieldset': { borderColor: '#D1D5DB', borderRadius: '6px' },
}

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
    borderBottom: `1px solid #F3F4F6`,
}

const TeamTimesheetPage = observer(function TeamTimesheetPage({ user }: { user: UserInfo }) {
    const isAdmin = isAdministrator(user.roles)
    const isManager = user.roles.includes('Manager')
    const queryClient = useQueryClient()

    const [statusTab, setStatusTab] = useState<StatusTab>('pending')
    const [deptFilter, setDeptFilter] = useState('all')
    const [search, setSearch] = useState('')
    const [weekFilter, setWeekFilter] = useState('all')
    const [projectFilter, setProjectFilter] = useState('all')
    const [actionTarget, setActionTarget] = useState<string | null>(null)
    const [viewTs, setViewTs] = useState<Timesheet | null>(null)
    const [rejectTarget, setRejectTarget] = useState<Timesheet | null>(null)
    const [rejectReason, setRejectReason] = useState('')
    const [rejectError, setRejectError] = useState('')

    // Its own key, since the bell reads ['timesheets'] without the attendance
    // comparison; still under 'timesheets', so every prefix invalidation reaches it.
    const { data: timesheets = [], isLoading } = useQuery({
        queryKey: ['timesheets', 'with-attendance'],
        queryFn: () => getTimesheets({ includeAttendance: true }),
    })

    /* The reason behind a sheet's present status — an HR Administrator's cancelled
       approval, or a rejection — lives in the status history, scoped server-side to
       what this viewer may see. Without it a week the manager already approved
       reappears in their queue with nothing saying why. */
    const { data: histories = [] } = useQuery({
        queryKey: ['timesheetStatusHistories'],
        queryFn: getTimesheetStatusHistories,
    })
    const latestComment = useMemo(() => latestCommentByTimesheet(histories), [histories])
    const noteFor = (ts: Timesheet) => currentReviewNote(ts.status, latestComment.get(ts.id))

    /* Nobody decides their own hours. A Manager's own submitted timesheet is inside
       their own department scope, so it lists here like anyone else's; the server
       refuses the approval (UpdateTimesheetStatus.OwnTimesheetMessage) and this keeps
       the buttons off the row. Timesheet.employeeId is the EmployeeProfile id. */
    const { data: profiles = [] } = useQuery({ queryKey: ['employeeProfiles'], queryFn: getEmployeeProfiles })
    const myProfileId = useMemo(() => profiles.find((p) => p.userId === user.id)?.id, [profiles, user.id])
    const isOwn = (ts: Timesheet) => myProfileId !== undefined && ts.employeeId === myProfileId

    const { data: departments = [] } = useQuery({
        queryKey: ['departments'],
        queryFn: getDepartments,
        enabled: isAdmin,
    })

    // The breakdown reads the same key; this only drives the dialog's spinner.
    const { isLoading: isDetailLoading } = useQuery({
        queryKey: ['timesheet', viewTs?.id],
        queryFn: () => getTimesheet(viewTs!.id),
        enabled: !!viewTs?.id,
    })

    const deptById = useMemo(
        () => new Map(departments.map((d) => [d.id, d.name])),
        [departments]
    )
    /* A sheet filed by someone with no department — a System Administrator — carries none, so
       the id can be absent as well as unknown. Both read as "—". */
    const deptNameOf = (id: number | null) =>
        (id === null ? undefined : deptById.get(id)) ?? '—'

    const approveMutation = useMutation({
        mutationFn: (id: string) => approveTimesheet(id),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['timesheets'] })
            setViewTs(null)
        },
        onSettled: () => setActionTarget(null),
    })

    const rejectMutation = useMutation({
        mutationFn: ({ id, comment }: { id: string; comment: string }) => rejectTimesheet(id, comment),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['timesheets'] })
            void queryClient.invalidateQueries({ queryKey: ['timesheetStatusHistories'] })
            setViewTs(null)
        },
        onSettled: () => setActionTarget(null),
    })

    function openRejectDialog(ts: Timesheet) {
        setRejectTarget(ts)
        setRejectReason('')
        setRejectError('')
    }

    function closeRejectDialog() {
        if (rejectMutation.isPending) return
        setRejectTarget(null)
        setRejectReason('')
        setRejectError('')
    }

    function confirmReject() {
        const target = rejectTarget
        if (!target) return
        const trimmed = rejectReason.trim()
        if (trimmed.length === 0) {
            setRejectError('Please provide a reason for rejecting this timesheet.')
            return
        }
        setActionTarget(target.id)
        rejectMutation.mutate(
            { id: target.id, comment: trimmed },
            { onSuccess: () => { setRejectTarget(null); setRejectReason(''); setRejectError('') } }
        )
    }

    const needsAction = (status: TimesheetStatus) => status === 'Submitted' || status === 'Resubmitted'

    // The week and project pickers offer only what the manager's sheets contain.
    const weekOptions = useMemo(
        () => Array.from(new Set(timesheets.map((t) => t.periodStart.slice(0, 10)))).sort((a, b) => b.localeCompare(a)),
        [timesheets],
    )
    const projectOptions = useMemo(() => {
        const byId = new Map<number, string>()
        for (const t of timesheets) for (const p of t.projectSummaries ?? []) byId.set(p.projectId, p.name)
        return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
    }, [timesheets])

    const hasFilters = search.trim() !== '' || weekFilter !== 'all' || projectFilter !== 'all' || deptFilter !== 'all'
    const clearFilters = () => { setSearch(''); setWeekFilter('all'); setProjectFilter('all'); setDeptFilter('all') }

    // Every filter but the status first, so the tab counts agree with what each tab shows.
    const inDept = useMemo(() => {
        let list = timesheets
        if (isAdmin && deptFilter !== 'all') {
            const deptId = departments.find((d) => d.name === deptFilter)?.id
            if (deptId != null) list = list.filter((t) => t.departmentId === deptId)
        }
        if (weekFilter !== 'all') list = list.filter((t) => t.periodStart.slice(0, 10) === weekFilter)
        if (projectFilter !== 'all') {
            const pid = Number(projectFilter)
            list = list.filter((t) => (t.projectSummaries ?? []).some((p) => p.projectId === pid))
        }
        const q = search.trim().toLowerCase()
        if (q) list = list.filter((t) => t.employeeName.toLowerCase().includes(q))
        return list
    }, [timesheets, deptFilter, departments, isAdmin, weekFilter, projectFilter, search])

    const filtered = useMemo(() => {
        return inDept.filter((t) => inTab(t, statusTab)).sort((a, b) => {
            const aDate = a.submittedAt ?? a.createdAt
            const bDate = b.submittedAt ?? b.createdAt
            return new Date(bDate).getTime() - new Date(aDate).getTime()
        })
    }, [inDept, statusTab])

    // What this viewer can actually decide — their own sheet waits for someone else.
    const toReviewCount = timesheets.filter((t) => needsAction(t.status) && !isOwn(t)).length

    const toReview = timesheets.filter((t) => needsAction(t.status) && !isOwn(t))
    const toReviewHours = Math.round(toReview.reduce((sum, t) => sum + (t.totalHours ?? 0), 0) * 10) / 10
    const approvedCount = timesheets.filter((t) => t.status === 'Approved').length
    const rejectedCount = timesheets.filter((t) => t.status === 'Rejected').length
    const mismatchCount = timesheets.filter((t) => (t.mismatchDayCount ?? 0) > 0).length

    const tabOrder: StatusTab[] = isAdmin
        ? ['all', 'pending', 'approved', 'rejected']
        : ['pending', 'approved', 'rejected', 'all']
    const tabs = tabOrder.map((value) => ({
        value,
        label: TAB_LABEL[value],
        count: inDept.filter((t) => inTab(t, value)).length,
        urgent: value === 'pending',
    }))

    const deptNames = useMemo(
        () => Array.from(new Set(departments.map((d) => d.name))).sort(),
        [departments]
    )

    const { exporting, exportCsv } = useTimesheetCsvExport()

    const isPendingView = viewTs ? needsAction(viewTs.status) && !isOwn(viewTs) : false
    const isActioning = viewTs ? actionTarget === viewTs.id : false

    return (
        <Stack spacing={2}>
            <StatGrid columns={4}>
                <StatCard
                    icon={<FactCheckRoundedIcon />} tone={toReviewCount > 0 ? 'warning' : 'neutral'}
                    label="Timesheets to review" value={String(toReviewCount)}
                    sub={toReviewCount === 0 ? 'Nothing waiting' : `${toReviewHours}h submitted`}
                />
                <StatCard
                    icon={<TaskAltRoundedIcon />} tone={approvedCount > 0 ? 'success' : 'neutral'}
                    label="Approved" value={String(approvedCount)} sub="timesheets approved"
                />
                <StatCard
                    icon={<ReplayRoundedIcon />} tone={rejectedCount > 0 ? 'error' : 'neutral'}
                    label="Rejected" value={String(rejectedCount)} sub="waiting for the employee to resubmit"
                />
                <StatCard
                    icon={<ScheduleRoundedIcon />} tone={mismatchCount > 0 ? 'info' : 'neutral'}
                    label="Hours don't match" value={String(mismatchCount)} sub="timesheets differing from attendance"
                />
            </StatGrid>

            <Paper
                elevation={0}
                sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '10px', overflow: 'hidden' }}
            >
                {/* Status filter and department filter */}
                <Box
                    sx={{
                        px: '14px',
                        py: '10px',
                        borderBottom: '1px solid', borderColor: 'divider',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: 1,
                    }}
                >
                    <StatusFilter options={tabs} value={statusTab} onChange={setStatusTab} />

                    {/* The same CSV as HR's All Timesheets, of the rows on screen — the
                        list is already scoped to the manager's departments. */}
                    <Button
                        size="small"
                        variant="outlined"
                        onClick={() => void exportCsv(filtered)}
                        disabled={filtered.length === 0 || exporting}
                        sx={{ fontSize: 12, textTransform: 'none', px: 1.5, py: '4px' }}
                    >
                        {exporting ? 'Preparing CSV…' : '⤓ Export CSV'}
                    </Button>
                </Box>

                {/* Search and filters */}
                <Box
                    sx={{
                        px: '14px',
                        py: '10px',
                        borderBottom: '1px solid', borderColor: 'divider',
                        display: 'flex',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 1,
                    }}
                >
                    <TextField
                        size="small"
                        placeholder="Search by name…"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        slotProps={{ htmlInput: { 'aria-label': 'Search by name' } }}
                        sx={{
                            minWidth: 220,
                            '& .MuiInputBase-input': { fontSize: 12, py: '6px' },
                            '& fieldset': { borderColor: '#D1D5DB', borderRadius: '6px' },
                        }}
                    />
                    <Select
                        size="small"
                        value={weekFilter}
                        onChange={(e) => setWeekFilter(e.target.value)}
                        inputProps={{ 'aria-label': 'Week' }}
                        sx={FILTER_SX}
                    >
                        <MenuItem value="all">All weeks</MenuItem>
                        {weekOptions.map((w) => (
                            <MenuItem key={w} value={w}>{weekLabel(w)}</MenuItem>
                        ))}
                    </Select>
                    {projectOptions.length > 0 && (
                        <Select
                            size="small"
                            value={projectFilter}
                            onChange={(e) => setProjectFilter(e.target.value)}
                            inputProps={{ 'aria-label': 'Project' }}
                            sx={FILTER_SX}
                        >
                            <MenuItem value="all">All projects</MenuItem>
                            {projectOptions.map((p) => (
                                <MenuItem key={p.id} value={String(p.id)}>{p.name}</MenuItem>
                            ))}
                        </Select>
                    )}
                    {isAdmin && deptNames.length > 0 && (
                        <Select
                            size="small"
                            value={deptFilter}
                            onChange={(e) => setDeptFilter(e.target.value)}
                            sx={FILTER_SX}
                        >
                            <MenuItem value="all">All Departments</MenuItem>
                            {deptNames.map((d) => (
                                <MenuItem key={d} value={d}>{d}</MenuItem>
                            ))}
                        </Select>
                    )}
                    {hasFilters && (
                        <Button
                            size="small"
                            onClick={clearFilters}
                            sx={{ fontSize: 12, textTransform: 'none', fontWeight: 600 }}
                        >
                            Clear filters
                        </Button>
                    )}
                </Box>

                {/* Content */}
                {isLoading ? (
                    <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
                        <CircularProgress size={24} />
                    </Box>
                ) : filtered.length === 0 ? (
                    hasFilters
                        ? <EmptyQueue title="No matching timesheets" body="Nothing on this tab matches the search and filters." />
                        : <EmptyQueue {...EMPTY[statusTab]} success={statusTab === 'pending'} />
                ) : (
                    <Box sx={{ overflowX: 'auto' }}>
                        <Table sx={{ width: '100%', borderCollapse: 'collapse' }}>
                            <TableHead>
                                <TableRow>
                                    <TableCell sx={TH}>Employee</TableCell>
                                    {isAdmin && <TableCell sx={TH}>Dept</TableCell>}
                                    <TableCell sx={TH}>Period</TableCell>
                                    <TableCell sx={TH}>Hours</TableCell>
                                    <TableCell sx={TH}>Status</TableCell>
                                    <TableCell sx={TH}>Submitted</TableCell>
                                    <TableCell sx={{ ...TH, textAlign: 'right' }}>Actions</TableCell>
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                {filtered.map((ts) => {
                                    const isPending = needsAction(ts.status)
                                    const decidable = isPending && (isAdmin || isManager) && !isOwn(ts)
                                    const isWorking = actionTarget === ts.id
                                    const deptName = deptNameOf(ts.departmentId)

                                    return (
                                        <TableRow
                                            key={ts.id}
                                            onClick={() => setViewTs(ts)}
                                            sx={{
                                                cursor: 'pointer',
                                                '&:last-child td': { borderBottom: 'none' },
                                                '&:hover td': { bgcolor: 'action.hover' },
                                            }}
                                        >
                                            <TableCell sx={TD}>
                                                <Stack direction="row" spacing={1.25} alignItems="flex-start">
                                                    <Initials name={ts.employeeName} />
                                                    <Box sx={{ minWidth: 0 }}>
                                                        <Typography sx={{ fontSize: 13, fontWeight: 600, color: 'text.primary', lineHeight: 1.4 }}>
                                                            {ts.employeeName}
                                                        </Typography>
                                                        {noteFor(ts) && <ReviewNote note={noteFor(ts)!} compact />}
                                                        {(ts.mismatchDayCount ?? 0) > 0 && (
                                                            <Box sx={{ mt: 0.5 }}><MismatchChip count={ts.mismatchDayCount} /></Box>
                                                        )}
                                                    </Box>
                                                </Stack>
                                            </TableCell>
                                            {isAdmin && (
                                                <TableCell sx={TD}>
                                                    {deptName !== '—' ? <DeptBadge dept={deptName} /> : <Box component="span" sx={{ color: 'text.secondary' }}>—</Box>}
                                                </TableCell>
                                            )}
                                            <TableCell sx={{ ...TD, whiteSpace: 'nowrap' }}>{formatPeriod(ts.periodStart, ts.periodEnd)}</TableCell>
                                            <TableCell sx={TD}>
                                                <Stack direction="row" spacing={1.25} alignItems="center">
                                                    <Box component="span" sx={{ fontWeight: 600, minWidth: 38 }}>
                                                        {Number(ts.totalHours).toFixed(1)}h
                                                    </Box>
                                                    <WeekBars hours={ts.dailyHours} />
                                                </Stack>
                                            </TableCell>
                                            <TableCell sx={TD}>
                                                <StatusBadge status={ts.status} />
                                            </TableCell>
                                            <TableCell
                                                sx={{ ...TD, color: 'text.secondary', whiteSpace: 'nowrap' }}
                                                title={ts.submittedAt ? exactDateTime(ts.submittedAt) : undefined}
                                            >
                                                {ts.submittedAt ? relativeDayLabel(ts.submittedAt) : '—'}
                                            </TableCell>
                                            <TableCell sx={{ ...TD, textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                                                <Stack direction="row" spacing={0.75} justifyContent="flex-end" alignItems="center">
                                                    {isPending && isOwn(ts) && (
                                                        <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mr: 0.5 }}>
                                                            Your own timesheet
                                                        </Typography>
                                                    )}
                                                    <Button
                                                        size="small"
                                                        variant="text"
                                                        onClick={() => setViewTs(ts)}
                                                        sx={{ ...ROW_BTN, color: 'text.secondary', '&:hover': { bgcolor: 'action.hover' } }}
                                                    >
                                                        View
                                                    </Button>
                                                    {decidable && (
                                                        <>
                                                            <Button
                                                                size="small"
                                                                variant="outlined"
                                                                color="error"
                                                                disabled={isWorking}
                                                                onClick={() => openRejectDialog(ts)}
                                                                sx={ROW_BTN}
                                                            >
                                                                Reject
                                                            </Button>
                                                            <Button
                                                                size="small"
                                                                variant="contained"
                                                                disabled={isWorking}
                                                                onClick={() => {
                                                                    setActionTarget(ts.id)
                                                                    approveMutation.mutate(ts.id)
                                                                }}
                                                                startIcon={isWorking && approveMutation.isPending ? <CircularProgress size={12} color="inherit" /> : null}
                                                                sx={{
                                                                    ...ROW_BTN,
                                                                    bgcolor: 'success.main',
                                                                    '&:hover': { bgcolor: 'success.dark' },
                                                                    boxShadow: 'none',
                                                                }}
                                                            >
                                                                Approve
                                                            </Button>
                                                        </>
                                                    )}
                                                </Stack>
                                            </TableCell>
                                        </TableRow>
                                    )
                                })}
                            </TableBody>
                        </Table>
                    </Box>
                )}
            </Paper>

            {/* Timesheet detail dialog */}
            <Dialog
                open={!!viewTs}
                onClose={() => setViewTs(null)}
                maxWidth="md"
                fullWidth
                scroll="paper"
                PaperProps={{ sx: { borderRadius: '12px' } }}
            >
                {viewTs && (
                    <>
                        <DialogTitle sx={{ pb: 1.5 }}>
                            <Stack direction="row" alignItems="center" spacing={1.5} flexWrap="wrap" useFlexGap>
                                <Typography sx={{ fontSize: 16, fontWeight: 700, color: 'text.primary' }}>
                                    {viewTs.employeeName}
                                </Typography>
                                <StatusBadge status={viewTs.status} />
                            </Stack>
                            <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.25 }}>
                                {[
                                    `Week of ${formatPeriod(viewTs.periodStart, viewTs.periodEnd)}`,
                                    isAdmin && viewTs.departmentId !== null ? deptNameOf(viewTs.departmentId) : null,
                                    viewTs.submittedAt
                                        ? `Submitted ${new Date(viewTs.submittedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`
                                        : null,
                                ].filter(Boolean).join(' · ')}
                            </Typography>
                        </DialogTitle>

                        <Divider />

                        <DialogContent sx={{ pt: 2.5 }}>
                            {isDetailLoading ? (
                                <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
                                    <CircularProgress size={24} />
                                </Box>
                            ) : (
                                <Stack spacing={2}>
                                    {noteFor(viewTs) && <ReviewNote note={noteFor(viewTs)!} />}
                                    {/* The same figures the HR Administrator reads on All
                                        Timesheets, laid out day by day with room to read
                                        each entry in full. */}
                                    <TimesheetDailyBreakdown ts={viewTs} title={null} layout="list" showSummary />
                                </Stack>
                            )}
                        </DialogContent>

                        <Divider />

                        <DialogActions sx={{ px: 3, py: 1.5, gap: 1 }}>
                            {isPendingView && (isAdmin || isManager) ? (
                                <>
                                    <Button
                                        variant="text"
                                        onClick={() => setViewTs(null)}
                                        sx={{ textTransform: 'none', color: 'text.secondary', mr: 'auto' }}
                                    >
                                        Close
                                    </Button>
                                    <Button
                                        variant="outlined"
                                        color="error"
                                        disabled={isActioning}
                                        onClick={() => {
                                            const target = viewTs
                                            setViewTs(null)
                                            openRejectDialog(target)
                                        }}
                                        sx={{ textTransform: 'none', fontWeight: 600 }}
                                    >
                                        Reject…
                                    </Button>
                                    <Button
                                        variant="contained"
                                        disabled={isActioning}
                                        onClick={() => {
                                            setActionTarget(viewTs.id)
                                            approveMutation.mutate(viewTs.id)
                                        }}
                                        startIcon={isActioning && approveMutation.isPending ? <CircularProgress size={14} color="inherit" /> : null}
                                        sx={{
                                            textTransform: 'none',
                                            fontWeight: 600,
                                            bgcolor: 'success.main',
                                            '&:hover': { bgcolor: 'success.dark' },
                                            boxShadow: 'none',
                                        }}
                                    >
                                        Approve
                                    </Button>
                                </>
                            ) : (
                                <Button
                                    variant="outlined"
                                    onClick={() => setViewTs(null)}
                                    sx={{ textTransform: 'none', borderColor: 'divider', color: 'text.secondary' }}
                                >
                                    Close
                                </Button>
                            )}
                        </DialogActions>
                    </>
                )}
            </Dialog>

            {/* Reject reason dialog */}
            <Dialog open={rejectTarget !== null} onClose={closeRejectDialog} maxWidth="xs" fullWidth>
                <DialogTitle sx={{ fontSize: 15, fontWeight: 600, color: 'text.primary', pb: 1 }}>
                    Reject timesheet
                </DialogTitle>
                <DialogContent sx={{ px: 3, py: 2 }}>
                    {rejectTarget && (
                        <Stack spacing={1.5}>
                            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
                                Please provide a reason. The employee will see this message.
                            </Typography>
                            <Box sx={{ fontSize: 12, color: 'text.secondary' }}>
                                <strong style={{ color: 'inherit' }}>{rejectTarget.employeeName}</strong>
                                {' · '}
                                {formatPeriod(rejectTarget.periodStart, rejectTarget.periodEnd)}
                                {' · '}
                                {Number(rejectTarget.totalHours).toFixed(1)} hrs
                            </Box>
                            <TextField
                                autoFocus
                                multiline
                                minRows={3}
                                maxRows={6}
                                fullWidth
                                placeholder="Reason for rejection (required)"
                                value={rejectReason}
                                onChange={(e) => {
                                    setRejectReason(e.target.value)
                                    if (rejectError) setRejectError('')
                                }}
                                error={!!rejectError}
                                helperText={rejectError || `${rejectReason.trim().length}/500`}
                                inputProps={{ maxLength: 500 }}
                                sx={{ '& .MuiInputBase-input': { fontSize: 13 } }}
                            />
                        </Stack>
                    )}
                </DialogContent>
                <DialogActions sx={{ px: 3, py: 1.75, gap: 1 }}>
                    <Button
                        size="small"
                        onClick={closeRejectDialog}
                        disabled={rejectMutation.isPending}
                        sx={{ textTransform: 'none', color: 'text.secondary' }}
                    >
                        Cancel
                    </Button>
                    <Button
                        size="small"
                        variant="contained"
                        disabled={rejectMutation.isPending || rejectReason.trim().length === 0}
                        onClick={confirmReject}
                        sx={{ textTransform: 'none', bgcolor: 'error.main', '&:hover': { bgcolor: 'error.dark' }, boxShadow: 'none' }}
                    >
                        {rejectMutation.isPending ? 'Rejecting…' : 'Confirm Reject'}
                    </Button>
                </DialogActions>
            </Dialog>
        </Stack>
    )
})

export default TeamTimesheetPage
