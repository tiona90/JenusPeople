import React, { useEffect, useMemo, useState } from 'react'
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
import TextField from '@mui/material/TextField'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import Typography from '@mui/material/Typography'
import { getAnnualLeaves, getLeaveStatusHistories, getLeaveTypes, updateLeaveStatus } from '../../lib/api'
import {
    approveButtonLabel, approveOutcome, canApproveInDialog, canDecide, canRejectInDialog, canReturn, isOpenStatus, statusChipLabel,
} from '../../lib/approval-stage'
import { isAwaitingDocument } from '../../lib/attachment-policy'
import { downloadCsv } from '../../lib/csv'
import { leavesToCsv } from '../../lib/leave-csv'
import { isAdministrator, isHrAdministrator } from '../../lib/roles'
import { resolveFileUrl } from '../../lib/api/file-url'
import type { AnnualLeave, AnnualLeaveStatus, LeaveStatusHistory, UserInfo } from '../../lib/types'
import { softBg, type SxColor } from '../../lib/theme-tokens'
import HourglassEmptyRoundedIcon from '@mui/icons-material/HourglassEmptyRounded'
import BeachAccessRoundedIcon from '@mui/icons-material/BeachAccessRounded'
import EventRoundedIcon from '@mui/icons-material/EventRounded'
import UpcomingRoundedIcon from '@mui/icons-material/UpcomingRounded'
import StatusFilter from '../ui/StatusFilter'
import { StatCard, StatGrid } from '../ui/StatCard'
import { EmptyQueue, Initials } from '../ui/ReviewQueue'
import { exactDateTime, leaveTiming, relativeDayLabel, ROW_BTN } from '../../lib/review-queue'
import ReturnLeaveDialog from './ReturnLeaveDialog'


const STATUS_COLORS: Record<string, { bg: SxColor; color: string }> = {
    Pending:   { bg: softBg('warning'), color: 'warning.dark' },
    AwaitingHrApproval: { bg: softBg('info'), color: 'info.dark' },
    Approved:  { bg: softBg('success'), color: 'success.dark' },
    Rejected:  { bg: softBg('error'), color: 'error.dark' },
    Cancelled: { bg: 'divider', color: 'text.secondary' },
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
            {statusChipLabel(status as AnnualLeaveStatus)}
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

function formatDate(d: string) {
    return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

const SECTION_LABEL = {
    fontSize: 10.5, fontWeight: 600, color: 'text.secondary',
    textTransform: 'uppercase' as const, letterSpacing: '0.05em',
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <Box>
            <Typography sx={{ ...SECTION_LABEL, mb: 0.75 }}>{title}</Typography>
            {children}
        </Box>
    )
}

function Tile({ label, value, hint, tone }: {
    label: string
    value: string
    hint?: string
    tone?: 'info' | 'warning' | 'success'
}) {
    return (
        <Box sx={{
            border: '1px solid', borderColor: 'divider', borderRadius: '8px',
            bgcolor: tone ? softBg(tone) : 'transparent', px: 1.5, py: 1, minWidth: 0,
        }}>
            <Typography sx={SECTION_LABEL}>{label}</Typography>
            <Typography sx={{
                fontSize: 14.5, fontWeight: 700, lineHeight: 1.35,
                color: tone ? `${tone}.dark` : 'text.primary',
            }}>
                {value}
            </Typography>
            {hint && <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>{hint}</Typography>}
        </Box>
    )
}

function FileLink({ href, label }: { href: string | undefined; label: string }) {
    if (!href) return null
    return (
        <Button
            size="small"
            variant="outlined"
            component="a"
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            download
            startIcon={<span aria-hidden>📎</span>}
            sx={{ fontSize: 12, textTransform: 'none', fontWeight: 600, borderRadius: '6px', py: '3px', px: 1.25 }}
        >
            {label}
        </Button>
    )
}

function requestedPhrase(iso: string) {
    const rel = relativeDayLabel(iso)
    if (rel === 'Today' || rel === 'Yesterday') return rel.toLowerCase()
    return rel.endsWith('ago') ? rel : `on ${rel}`
}

type StatusTab = 'all' | 'pending' | 'approved' | 'rejected'

const LEAVE_TAB_LABEL: Record<StatusTab, string> = {
    pending: 'Pending',
    approved: 'Approved',
    rejected: 'Rejected',
    all: 'All',
}

const EMPTY: Record<StatusTab, { title: string; body: string }> = {
    pending: { title: 'All caught up', body: 'No leave requests are waiting for a decision.' },
    approved: { title: 'No approved leave', body: 'Requests you approve will be listed here.' },
    rejected: { title: 'No rejected leave', body: 'Requests that were turned down will be listed here.' },
    all: { title: 'No leave requests yet', body: 'Your team’s leave requests will appear here once filed.' },
}

/** "5 – 7 Oct 2026", "28 Sept – 2 Oct 2026", or a single date for a one-day leave. */
function formatRange(start: string, end: string) {
    const s = new Date(start)
    const e = new Date(end)
    if (s.toDateString() === e.toDateString()) return formatDate(start)
    const sameYear = s.getFullYear() === e.getFullYear()
    const sameMonth = sameYear && s.getMonth() === e.getMonth()
    const left = s.toLocaleDateString('en-GB', sameMonth
        ? { day: 'numeric' }
        : sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })
    return `${left} – ${formatDate(end)}`
}

// The Pending tab is every request still waiting on somebody, HR included.
function inLeaveTab(status: AnnualLeaveStatus, tab: StatusTab) {
    if (tab === 'pending') return isOpenStatus(status)
    if (tab === 'approved') return status === 'Approved'
    if (tab === 'rejected') return status === 'Rejected'
    return true
}

const FILTER_SX = {
    fontSize: 12,
    '& .MuiSelect-select': { py: '5px', px: '10px' },
    '& fieldset': { borderColor: '#D1D5DB', borderRadius: '6px' },
}

const DATE_SX = {
    width: 150,
    '& .MuiInputBase-input': { fontSize: 12, py: '6px' },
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

const TeamLeavePage = observer(function TeamLeavePage({ user }: { user: UserInfo }) {
    const isAdmin = isAdministrator(user.roles)
    const isManager = user.roles.includes('Manager')
    const viewer = { isHrAdministrator: isHrAdministrator(user.roles), isManager, userId: user.id }
    const queryClient = useQueryClient()

    const defaultTab: StatusTab = isManager && !isAdmin ? 'pending' : 'all'
    const [statusTab, setStatusTab] = useState<StatusTab>(defaultTab)
    const [deptFilter, setDeptFilter] = useState('all')
    const [search, setSearch] = useState('')
    const [typeFilter, setTypeFilter] = useState('all')
    // YYYY-MM-DD from the date inputs; a request is shown when it overlaps the range.
    const [fromDate, setFromDate] = useState('')
    const [toDate, setToDate] = useState('')
    const [actionTarget, setActionTarget] = useState<string | null>(null)
    const [viewLeave, setViewLeave] = useState<AnnualLeave | null>(null)
    const [rejectTarget, setRejectTarget] = useState<AnnualLeave | null>(null)
    const [returnTarget, setReturnTarget] = useState<AnnualLeave | null>(null)
    const [rejectReason, setRejectReason] = useState('')
    const [rejectError, setRejectError] = useState('')

    useEffect(() => {
        const sync = () => {
            if (window.location.hash === '#team-leave-approvals') {
                setStatusTab('pending')
            } else if (window.location.hash === '#team-leave') {
                setStatusTab(defaultTab)
            }
        }
        sync()
        window.addEventListener('hashchange', sync)
        return () => window.removeEventListener('hashchange', sync)
    }, [defaultTab])

    const { data: allLeaves = [], isLoading } = useQuery({
        queryKey: ['annualLeaves'],
        queryFn: getAnnualLeaves,
    })

    const { data: leaveTypes = [] } = useQuery({
        queryKey: ['leaveTypes'],
        queryFn: getLeaveTypes,
    })

    const { data: histories = [] } = useQuery({
        queryKey: ['leaveStatusHistories'],
        queryFn: getLeaveStatusHistories,
    })

    const leaveTypeById = useMemo(
        () => new Map(leaveTypes.map((lt) => [lt.id, lt])),
        [leaveTypes]
    )

    const departments = useMemo(
        () => Array.from(new Set(allLeaves.map((l) => l.departmentName).filter(Boolean))).sort(),
        [allLeaves]
    )

    const latestHistoryByLeave = useMemo(() => {
        const map = new Map<string, LeaveStatusHistory>()
        for (const h of histories) {
            const prev = map.get(h.annualLeaveId)
            if (!prev || new Date(h.changedAt) > new Date(prev.changedAt)) {
                map.set(h.annualLeaveId, h)
            }
        }
        return map
    }, [histories])

    const overlappingForView = useMemo(() => {
        if (!viewLeave) return [] as AnnualLeave[]
        const viewStart = new Date(viewLeave.startDate).getTime()
        const viewEnd = new Date(viewLeave.endDate).getTime()
        return allLeaves.filter((l) =>
            l.id !== viewLeave.id
            && l.departmentName === viewLeave.departmentName
            && (isOpenStatus(l.status) || l.status === 'Approved')
            && new Date(l.startDate).getTime() <= viewEnd
            && new Date(l.endDate).getTime() >= viewStart
        )
    }, [viewLeave, allLeaves])

    const approveMutation = useMutation({
        mutationFn: (id: string) => updateLeaveStatus(id, 'Approved'),
        onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['annualLeaves'] }),
        onSettled: () => setActionTarget(null),
    })

    const rejectMutation = useMutation({
        mutationFn: ({ id, comment }: { id: string; comment: string }) => updateLeaveStatus(id, 'Rejected', comment),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['annualLeaves'] })
            void queryClient.invalidateQueries({ queryKey: ['leaveStatusHistories'] })
        },
        onSettled: () => setActionTarget(null),
    })

    function openRejectDialog(leave: AnnualLeave) {
        setRejectTarget(leave)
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
            setRejectError('Please provide a reason for rejecting this request.')
            return
        }
        setActionTarget(target.id)
        rejectMutation.mutate(
            { id: target.id, comment: trimmed },
            { onSuccess: () => { setRejectTarget(null); setRejectReason(''); setRejectError('') } }
        )
    }

    // The leave types this manager's requests use, so the picker offers nothing empty.
    const typeOptions = useMemo(() => {
        const ids = new Set(allLeaves.map((l) => l.leaveTypeId).filter((id): id is number => id != null))
        return leaveTypes.filter((lt) => ids.has(lt.id)).sort((a, b) => a.name.localeCompare(b.name))
    }, [allLeaves, leaveTypes])

    const hasFilters = search.trim() !== '' || typeFilter !== 'all' || fromDate !== '' || toDate !== '' || deptFilter !== 'all'
    const clearFilters = () => { setSearch(''); setTypeFilter('all'); setFromDate(''); setToDate(''); setDeptFilter('all') }

    // Every filter but the status first, so the tab counts agree with what each tab shows.
    const inDept = useMemo(() => {
        let list = allLeaves
        if (deptFilter !== 'all') list = list.filter((l) => l.departmentName === deptFilter)
        if (typeFilter !== 'all') list = list.filter((l) => l.leaveTypeId === Number(typeFilter))
        /* Leave dates are calendar dates: compared as YYYY-MM-DD strings, never through
           Date, so no time zone can move a day. */
        if (fromDate) list = list.filter((l) => l.endDate.slice(0, 10) >= fromDate)
        if (toDate) list = list.filter((l) => l.startDate.slice(0, 10) <= toDate)
        const q = search.trim().toLowerCase()
        if (q) list = list.filter((l) => l.employeeName.toLowerCase().includes(q))
        return list
    }, [allLeaves, deptFilter, typeFilter, fromDate, toDate, search])

    const filtered = useMemo(
        () => inDept
            .filter((l) => inLeaveTab(l.status, statusTab))
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
        [inDept, statusTab],
    )

    const tabOrder: StatusTab[] = isAdmin
        ? ['all', 'pending', 'approved', 'rejected']
        : ['pending', 'approved', 'all']
    const tabs = tabOrder.map((value) => ({
        value,
        label: LEAVE_TAB_LABEL[value],
        count: inDept.filter((l) => inLeaveTab(l.status, value)).length,
        urgent: value === 'pending',
    }))

    // What this viewer can act on right now — a request with HR, or their own, waits for someone else.
    const toDecideCount = allLeaves.filter((l) =>
        isOpenStatus(l.status)
        && canDecide(l, viewer, l.leaveTypeId != null ? leaveTypeById.get(l.leaveTypeId) : undefined),
    ).length

    // Summary tiles. Leave dates are calendar dates, compared as YYYY-MM-DD strings.
    const pad = (n: number) => String(n).padStart(2, '0')
    const now = new Date()
    const todayIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
    const weekAhead = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7)
    const weekIso = `${weekAhead.getFullYear()}-${pad(weekAhead.getMonth() + 1)}-${pad(weekAhead.getDate())}`
    const monthStart = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`
    const monthEnd = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-31`
    const approved = allLeaves.filter((l) => l.status === 'Approved')
    const awayToday = approved.filter((l) => l.startDate.slice(0, 10) <= todayIso && l.endDate.slice(0, 10) >= todayIso).length
    const startingSoon = approved.filter((l) => l.startDate.slice(0, 10) > todayIso && l.startDate.slice(0, 10) <= weekIso).length
    const awayThisMonth = new Set(
        approved.filter((l) => l.endDate.slice(0, 10) >= monthStart && l.startDate.slice(0, 10) <= monthEnd).map((l) => l.employeeId ?? l.employeeName),
    ).size
    const needDocument = allLeaves.filter((l) =>
        isOpenStatus(l.status) && isAwaitingDocument(l.leaveTypeId != null ? leaveTypeById.get(l.leaveTypeId) : undefined, l.evidenceUrl),
    ).length

    // On a single-status tab every badge in the column reads the same word, so it
    // carries no information. Give the slot to the reason instead — the one field
    // that previously required opening View on every row.
    const showStatus = statusTab === 'all'

    return (
        <Stack spacing={2}>
            <StatGrid columns={4}>
                <StatCard
                    icon={<HourglassEmptyRoundedIcon />} tone={toDecideCount > 0 ? 'warning' : 'neutral'}
                    label="Leave awaiting decision" value={String(toDecideCount)}
                    sub={toDecideCount === 0 ? 'Nothing waiting' : `${needDocument} need a document`}
                />
                <StatCard
                    icon={<BeachAccessRoundedIcon />} tone={awayToday > 0 ? 'info' : 'neutral'}
                    label="Away today" value={String(awayToday)}
                    sub={awayToday === 1 ? 'person out today' : 'people out today'}
                />
                <StatCard
                    icon={<UpcomingRoundedIcon />} tone={startingSoon > 0 ? 'primary' : 'neutral'}
                    label="Starting soon" value={String(startingSoon)}
                    sub="approved, starting in the next 7 days"
                />
                <StatCard
                    icon={<EventRoundedIcon />} tone={awayThisMonth > 0 ? 'primary' : 'neutral'}
                    label="Away this month" value={String(awayThisMonth)}
                    sub={awayThisMonth === 1 ? 'person with approved leave' : 'people with approved leave'}
                />
            </StatGrid>
            <Paper
                elevation={0}
                sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '10px', overflow: 'hidden' }}
            >
                {/* Status filter and department filter — the topbar already titles the page. */}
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

                    {/* The same CSV as HR's Leave Management, of the rows on screen — the
                        list is already scoped to the manager's departments. */}
                    <Button
                        size="small"
                        variant="outlined"
                        disabled={filtered.length === 0}
                        onClick={() => downloadCsv(
                            leavesToCsv(filtered, leaveTypeById, histories),
                            `leave-requests-${new Date().toISOString().slice(0, 10)}.csv`,
                        )}
                        sx={{ fontSize: 12, textTransform: 'none', px: 1.5, py: '4px' }}
                    >
                        ⤓ Export CSV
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
                    {typeOptions.length > 0 && (
                        <Select
                            size="small"
                            value={typeFilter}
                            onChange={(e) => setTypeFilter(e.target.value)}
                            sx={FILTER_SX}
                        >
                            <MenuItem value="all">All leave types</MenuItem>
                            {typeOptions.map((lt) => (
                                <MenuItem key={lt.id} value={String(lt.id)}>{lt.name}</MenuItem>
                            ))}
                        </Select>
                    )}
                    <Stack direction="row" spacing={0.75} alignItems="center">
                        <TextField
                            size="small"
                            type="date"
                            value={fromDate}
                            onChange={(e) => setFromDate(e.target.value)}
                            slotProps={{ htmlInput: { 'aria-label': 'From date', max: toDate || undefined } }}
                            sx={DATE_SX}
                        />
                        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>to</Typography>
                        <TextField
                            size="small"
                            type="date"
                            value={toDate}
                            onChange={(e) => setToDate(e.target.value)}
                            slotProps={{ htmlInput: { 'aria-label': 'To date', min: fromDate || undefined } }}
                            sx={DATE_SX}
                        />
                    </Stack>
                    {isAdmin && departments.length > 0 && (
                        <Select
                            size="small"
                            value={deptFilter}
                            onChange={(e) => setDeptFilter(e.target.value)}
                            sx={FILTER_SX}
                        >
                            <MenuItem value="all">All Departments</MenuItem>
                            {departments.map((d) => (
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
                        ? <EmptyQueue title="No matching requests" body="Nothing on this tab matches the search and filters." />
                        : <EmptyQueue {...EMPTY[statusTab]} success={statusTab === 'pending'} />
                ) : (
                    <Box sx={{ overflowX: 'auto' }}>
                        <Table sx={{ width: '100%', borderCollapse: 'collapse' }}>
                            <TableHead>
                                <TableRow>
                                    <TableCell sx={TH}>Employee</TableCell>
                                    {isAdmin && <TableCell sx={TH}>Dept</TableCell>}
                                    <TableCell sx={TH}>Leave Type</TableCell>
                                    <TableCell sx={TH}>Dates</TableCell>
                                    <TableCell sx={TH}>Days</TableCell>
                                    {showStatus
                                        ? <TableCell sx={TH}>Status</TableCell>
                                        : <TableCell sx={TH}>Reason</TableCell>}
                                    <TableCell sx={TH}>Requested</TableCell>
                                    <TableCell sx={{ ...TH, textAlign: 'right' }}>Actions</TableCell>
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                {filtered.map((leave) => {
                                    const isOpen = isOpenStatus(leave.status)
                                    const leaveType = leave.leaveTypeId != null ? leaveTypeById.get(leave.leaveTypeId) : undefined
                                    const decidable = canDecide(leave, viewer, leaveType)
                                    const isWorking = actionTarget === leave.id
                                    const leaveTypeName = leaveType?.name ?? 'Annual Leave'
                                    const approveLabel = approveButtonLabel(approveOutcome(leave, leaveType, viewer))
                                    /* Mirrors AttachmentPolicyRule, which refuses the
                                       approval outright: a Required type's document is
                                       checked when the request is approved, not when it
                                       is filed, so this row can be waiting on one. */
                                    const awaitingDocument = isAwaitingDocument(leaveType, leave.evidenceUrl)

                                    return (
                                        <TableRow
                                            key={leave.id}
                                            onClick={() => setViewLeave(leave)}
                                            sx={{
                                                cursor: 'pointer',
                                                '&:last-child td': { borderBottom: 'none' },
                                                '&:hover td': { bgcolor: 'action.hover' },
                                            }}
                                        >
                                            <TableCell sx={TD}>
                                                <Stack direction="row" spacing={1.25} alignItems="flex-start">
                                                    <Initials name={leave.employeeName} />
                                                    <Box sx={{ minWidth: 0 }}>
                                                        <Typography sx={{ fontSize: 13, fontWeight: 600, color: 'text.primary', lineHeight: 1.4 }}>
                                                            {leave.employeeName}
                                                        </Typography>
                                                        {/* Coverage under the name rather than in its own
                                                            column: it is a footnote to who is away. Without
                                                            it the only way to see who is holding the fort
                                                            was to open the request. */}
                                                        {leave.delegateName && (
                                                            <Box sx={{ fontSize: 11, color: 'text.secondary', mt: 0.25 }}>
                                                                Covered by {leave.delegateName}
                                                            </Box>
                                                        )}
                                                    </Box>
                                                </Stack>
                                            </TableCell>
                                            {isAdmin && (
                                                <TableCell sx={TD}>
                                                    <DeptBadge dept={leave.departmentName} />
                                                </TableCell>
                                            )}
                                            <TableCell sx={TD}>{leaveTypeName}</TableCell>
                                            <TableCell sx={{ ...TD, whiteSpace: 'nowrap' }}>{formatRange(leave.startDate, leave.endDate)}</TableCell>
                                            <TableCell sx={{ ...TD, whiteSpace: 'nowrap' }}>
                                                <Box component="span" sx={{ fontWeight: 600 }}>{leave.totalDays}</Box>
                                                <Box component="span" sx={{ color: 'text.secondary' }}>
                                                    {' '}{Number(leave.totalDays) === 1 ? 'day' : 'days'}
                                                </Box>
                                            </TableCell>
                                            {showStatus ? (
                                                <TableCell sx={TD}>
                                                    <StatusBadge status={leave.status} />
                                                </TableCell>
                                            ) : (
                                                <TableCell sx={TD} title={leave.reason ?? undefined}>
                                                    <Box sx={{
                                                        maxWidth: 260,
                                                        overflow: 'hidden',
                                                        textOverflow: 'ellipsis',
                                                        whiteSpace: 'nowrap',
                                                        color: leave.reason ? 'text.secondary' : 'text.disabled',
                                                    }}>
                                                        {leave.reason || '—'}
                                                    </Box>
                                                </TableCell>
                                            )}
                                            <TableCell
                                                sx={{ ...TD, color: 'text.secondary', whiteSpace: 'nowrap' }}
                                                title={exactDateTime(leave.createdAt)}
                                            >
                                                {relativeDayLabel(leave.createdAt)}
                                            </TableCell>
                                            <TableCell sx={{ ...TD, textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                                                <Stack direction="row" spacing={0.75} justifyContent="flex-end" alignItems="center">
                                                    {isOpen && !decidable && (
                                                        <Box component="span" sx={{
                                                            fontSize: 11, fontWeight: 600, color: 'info.dark',
                                                            bgcolor: softBg('info'), px: 1, py: '2px', borderRadius: '10px',
                                                            whiteSpace: 'nowrap', mr: 0.5,
                                                        }}>
                                                            With HR
                                                        </Box>
                                                    )}
                                                    {isOpen && decidable && awaitingDocument && (
                                                        <Box component="span" sx={{
                                                            fontSize: 11, fontWeight: 600, color: 'warning.dark',
                                                            bgcolor: softBg('warning'), px: 1, py: '2px', borderRadius: '10px',
                                                            whiteSpace: 'nowrap', mr: 0.5,
                                                        }}>
                                                            📎 Awaiting document
                                                        </Box>
                                                    )}
                                                    <Button
                                                        size="small"
                                                        variant="text"
                                                        onClick={() => setViewLeave(leave)}
                                                        sx={{ ...ROW_BTN, color: 'text.secondary', '&:hover': { bgcolor: 'action.hover' } }}
                                                    >
                                                        View
                                                    </Button>
                                                    {isOpen && decidable && (() => {
                                                        /* Return sits first where the viewer may return it —
                                                           Return · Approve · Reject, the order HR's rows use;
                                                           otherwise Reject · Approve as before. */
                                                        const returnable = canReturn(leave, viewer, leaveType)
                                                        const rejectButton = (
                                                            <Button
                                                                size="small"
                                                                variant="outlined"
                                                                color="error"
                                                                disabled={isWorking}
                                                                onClick={() => openRejectDialog(leave)}
                                                                sx={ROW_BTN}
                                                            >
                                                                Reject
                                                            </Button>
                                                        )
                                                        const approveButton = (
                                                            <Button
                                                                size="small"
                                                                variant="contained"
                                                                disabled={isWorking || awaitingDocument}
                                                                onClick={() => {
                                                                    setActionTarget(leave.id)
                                                                    approveMutation.mutate(leave.id)
                                                                }}
                                                                startIcon={isWorking && approveMutation.isPending ? <CircularProgress size={12} color="inherit" /> : null}
                                                                sx={{
                                                                    ...ROW_BTN,
                                                                    whiteSpace: 'nowrap',
                                                                    bgcolor: 'success.main',
                                                                    '&:hover': { bgcolor: 'success.dark' },
                                                                    boxShadow: 'none',
                                                                }}
                                                            >
                                                                {approveLabel}
                                                            </Button>
                                                        )
                                                        return returnable ? (
                                                            <>
                                                                <Button
                                                                    size="small"
                                                                    variant="outlined"
                                                                    disabled={isWorking}
                                                                    onClick={() => setReturnTarget(leave)}
                                                                    sx={{ ...ROW_BTN, color: 'text.primary', borderColor: 'divider' }}
                                                                >
                                                                    Return
                                                                </Button>
                                                                {approveButton}
                                                                {rejectButton}
                                                            </>
                                                        ) : (
                                                            <>
                                                                {rejectButton}
                                                                {approveButton}
                                                            </>
                                                        )
                                                    })()}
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
            {/* Leave detail dialog */}
            <Dialog
                open={viewLeave !== null}
                onClose={() => setViewLeave(null)}
                maxWidth="sm"
                fullWidth
                scroll="paper"
                PaperProps={{ sx: { borderRadius: '12px' } }}
            >
                {viewLeave && (() => {
                    const viewType = viewLeave.leaveTypeId != null ? leaveTypeById.get(viewLeave.leaveTypeId) : undefined
                    const viewTypeName = viewType?.name ?? 'Annual Leave'
                    const timing = leaveTiming(viewLeave.startDate, viewLeave.endDate)
                    const evidence = viewLeave.evidenceUrl && viewLeave.evidenceUrl.trim() !== '' ? viewLeave.evidenceUrl : null
                    const awaitingDoc = isOpenStatus(viewLeave.status) && isAwaitingDocument(viewType, viewLeave.evidenceUrl)
                    const fb = latestHistoryByLeave.get(viewLeave.id)
                    return (
                        <>
                            <DialogTitle sx={{ pb: 1.5 }}>
                                <Stack direction="row" alignItems="center" spacing={1.25} flexWrap="wrap" useFlexGap>
                                    <Initials name={viewLeave.employeeName} />
                                    <Typography sx={{ fontSize: 16, fontWeight: 700, color: 'text.primary' }}>
                                        {viewLeave.employeeName}
                                    </Typography>
                                    <StatusBadge status={viewLeave.status} />
                                </Stack>
                                <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.5 }}>
                                    {[
                                        viewTypeName,
                                        isAdmin ? viewLeave.departmentName : null,
                                        `Requested ${requestedPhrase(viewLeave.createdAt)}`,
                                    ].filter(Boolean).join(' · ')}
                                </Typography>
                            </DialogTitle>

                            <Divider />

                            <DialogContent sx={{ pt: 2.5 }}>
                                <Stack spacing={2.25}>
                                    {fb?.comment && (viewLeave.status === 'Rejected' || viewLeave.status === 'Approved') && (
                                        <Box sx={{
                                            p: '10px 12px', borderRadius: '6px', fontSize: 13,
                                            bgcolor: softBg(viewLeave.status === 'Rejected' ? 'error' : 'success'),
                                            color: viewLeave.status === 'Rejected' ? 'error.dark' : 'success.dark',
                                            borderLeft: '3px solid',
                                            borderLeftColor: viewLeave.status === 'Rejected' ? 'error.main' : 'success.main',
                                        }}>
                                            <Box component="span" sx={{ fontWeight: 600 }}>
                                                {viewLeave.status === 'Rejected' ? 'Rejected by' : 'Note from'} {fb.changedByUserName}
                                            </Box>
                                            {' — '}
                                            <Box component="span" sx={{ fontStyle: 'italic' }}>&ldquo;{fb.comment}&rdquo;</Box>
                                        </Box>
                                    )}
                                    {awaitingDoc && (
                                        <Box sx={{
                                            p: '10px 12px', borderRadius: '6px', fontSize: 13,
                                            bgcolor: softBg('warning'), color: 'warning.dark',
                                            borderLeft: '3px solid', borderLeftColor: 'warning.main',
                                        }}>
                                            📎 {viewTypeName} needs a supporting document before it can be approved.
                                        </Box>
                                    )}

                                    {/* At a glance: when, how long, and how soon. */}
                                    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '2fr 1fr 1.3fr' }, gap: 1 }}>
                                        <Tile label="Dates" value={formatRange(viewLeave.startDate, viewLeave.endDate)} />
                                        <Tile
                                            label="Days"
                                            value={`${viewLeave.totalDays} ${Number(viewLeave.totalDays) === 1 ? 'day' : 'days'}`}
                                            hint="Working days"
                                        />
                                        <Tile label="When" value={timing.text} tone={timing.tone} />
                                    </Box>

                                    {viewLeave.reason && (
                                        <Section title="Reason">
                                            <Typography sx={{ fontSize: 13, color: 'text.primary', whiteSpace: 'pre-line' }}>
                                                {viewLeave.reason}
                                            </Typography>
                                        </Section>
                                    )}

                                    <Section title="Cover">
                                        {viewLeave.delegateName ? (
                                            <Stack spacing={1}>
                                                <Stack direction="row" spacing={1} alignItems="center">
                                                    <Initials name={viewLeave.delegateName} />
                                                    <Typography sx={{ fontSize: 13, color: 'text.primary' }}>
                                                        <Box component="span" sx={{ fontWeight: 600 }}>{viewLeave.delegateName}</Box>
                                                        <Box component="span" sx={{ color: 'text.secondary' }}> is covering</Box>
                                                    </Typography>
                                                </Stack>
                                                {viewLeave.coverageNote && (
                                                    <Box sx={{
                                                        pl: 1.25, borderLeft: '2px solid', borderLeftColor: 'divider',
                                                        fontSize: 13, color: 'text.secondary', whiteSpace: 'pre-line',
                                                    }}>
                                                        {viewLeave.coverageNote}
                                                    </Box>
                                                )}
                                            </Stack>
                                        ) : (
                                            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Nobody nominated.</Typography>
                                        )}
                                    </Section>

                                    {(evidence || viewLeave.coverageAttachmentUrl) && (
                                        <Section title="Attachments">
                                            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                                                {/* Valueless download: the server sends the real file
                                                    name in Content-Disposition, and deriving one from
                                                    the path would yield a bare, extensionless id. */}
                                                {evidence && <FileLink href={resolveFileUrl(evidence)} label="Supporting document" />}
                                                {viewLeave.coverageAttachmentUrl && (
                                                    <FileLink href={resolveFileUrl(viewLeave.coverageAttachmentUrl)} label="Handover document" />
                                                )}
                                            </Stack>
                                        </Section>
                                    )}

                                    <Section title="Others away in the team">
                                        {overlappingForView.length === 0 ? (
                                            <Typography sx={{ fontSize: 13, color: 'success.dark' }}>
                                                ● Nobody else in {viewLeave.departmentName || 'the department'} is off on these days.
                                            </Typography>
                                        ) : (
                                            <Stack spacing={0.75}>
                                                <Typography sx={{ fontSize: 12.5, color: 'warning.dark', fontWeight: 600 }}>
                                                    ⚠ {overlappingForView.length} {overlappingForView.length === 1 ? 'person overlaps' : 'people overlap'} with these dates
                                                </Typography>
                                                {overlappingForView.slice(0, 6).map((c) => (
                                                    <Stack key={c.id} direction="row" spacing={1} alignItems="center" sx={{ fontSize: 12.5 }}>
                                                        <Box component="span" sx={{ fontWeight: 600, color: 'text.primary' }}>{c.employeeName}</Box>
                                                        <Box component="span" sx={{ color: 'text.secondary' }}>{formatRange(c.startDate, c.endDate)}</Box>
                                                        <StatusBadge status={c.status} />
                                                    </Stack>
                                                ))}
                                                {overlappingForView.length > 6 && (
                                                    <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>
                                                        …and {overlappingForView.length - 6} more
                                                    </Typography>
                                                )}
                                            </Stack>
                                        )}
                                    </Section>

                                    <Typography sx={{ fontSize: 11.5, color: 'text.disabled' }}>
                                        Requested {formatDate(viewLeave.createdAt)}
                                        {viewLeave.approvedAt && ` · Decided ${formatDate(viewLeave.approvedAt)}`}
                                    </Typography>
                                </Stack>
                            </DialogContent>
                            <Divider />
                        </>
                    )
                })()}
                <DialogActions sx={{ px: 3, py: 1.75, gap: 1 }}>
                    <Button
                        onClick={() => setViewLeave(null)}
                        sx={{ textTransform: 'none', color: 'text.secondary', mr: 'auto' }}
                    >
                        Close
                    </Button>
                    {viewLeave && canRejectInDialog(viewLeave, viewer, viewLeave.leaveTypeId != null ? leaveTypeById.get(viewLeave.leaveTypeId) : undefined) && (
                        <Button
                            variant="outlined"
                            color="error"
                            disabled={rejectMutation.isPending}
                            onClick={() => {
                                const target = viewLeave
                                setViewLeave(null)
                                openRejectDialog(target)
                            }}
                            sx={{ textTransform: 'none', fontWeight: 600 }}
                        >
                            Reject…
                        </Button>
                    )}
                    {viewLeave && canApproveInDialog(viewLeave, viewer, viewLeave.leaveTypeId != null ? leaveTypeById.get(viewLeave.leaveTypeId) : undefined) && (
                        <Button
                            variant="contained"
                            disabled={approveMutation.isPending || isAwaitingDocument(
                                viewLeave.leaveTypeId != null ? leaveTypeById.get(viewLeave.leaveTypeId) : undefined,
                                viewLeave.evidenceUrl,
                            )}
                            onClick={() => {
                                setActionTarget(viewLeave.id)
                                approveMutation.mutate(viewLeave.id)
                                setViewLeave(null)
                            }}
                            sx={{ textTransform: 'none', fontWeight: 600, bgcolor: 'success.main', '&:hover': { bgcolor: 'success.dark' }, boxShadow: 'none' }}
                        >
                            {approveButtonLabel(approveOutcome(
                                viewLeave,
                                viewLeave.leaveTypeId != null ? leaveTypeById.get(viewLeave.leaveTypeId) : undefined,
                                viewer,
                            ))}
                        </Button>
                    )}
                </DialogActions>
            </Dialog>

            {/* Reject reason dialog */}
            <Dialog open={rejectTarget !== null} onClose={closeRejectDialog} maxWidth="xs" fullWidth>
                <DialogTitle sx={{ fontSize: 15, fontWeight: 600, color: 'text.primary', pb: 1 }}>
                    Reject leave request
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
                                {formatDate(rejectTarget.startDate)} – {formatDate(rejectTarget.endDate)}
                                {' · '}
                                {rejectTarget.totalDays} day{rejectTarget.totalDays === 1 ? '' : 's'}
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
            <ReturnLeaveDialog leave={returnTarget} onClose={() => setReturnTarget(null)} />
        </Stack>
    )
})

export default TeamLeavePage
