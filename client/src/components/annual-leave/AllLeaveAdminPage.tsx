import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { observer } from 'mobx-react-lite'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import CircularProgress from '@mui/material/CircularProgress'
import {
    getAnnualLeaves, getAppSettings, getDepartments, getEmployeeProfiles, getHolidays,
    getLeaveStatusHistories, getLeaveTypes, updateLeaveStatus,
} from '../../lib/api'
import {
    approveButtonLabel, approveOutcome, canCancelApproved, canDecide, canReturn, isManagersRejection, isOpenStatus, isWithManager,
    statusChipLabel, type ApprovalViewer,
} from '../../lib/approval-stage'
import { isAwaitingDocument } from '../../lib/attachment-policy'
import { isHrAdministrator } from '../../lib/roles'
import { resolveFileUrl } from '../../lib/api/file-url'
import { getApiErrorMessage } from '../../lib/api/error-utils'
import {
    allowanceForLeaveType, allowanceForRequest, annualLeaveAllowance, describeAllowance, employeeAnnualEntitlement,
} from '../../lib/leave-allowance'
import { downloadCsv } from '../../lib/csv'
import { leavesToCsv } from '../../lib/leave-csv'
import { softBg, type SemanticPalette, type SxColor } from '../../lib/theme-tokens'
import { exactDateTime, leaveTiming, relativeDayLabel } from '../../lib/review-queue'
import StatusFilter from '../ui/StatusFilter'
import { EmptyQueue } from '../ui/ReviewQueue'
import BeachAccessRoundedIcon from '@mui/icons-material/BeachAccessRounded'
import EventRoundedIcon from '@mui/icons-material/EventRounded'
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded'
import HourglassEmptyRoundedIcon from '@mui/icons-material/HourglassEmptyRounded'
import SearchRoundedIcon from '@mui/icons-material/SearchRounded'
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded'
import type {
    AnnualLeave, EmployeeProfile, LeaveStatusHistory, LeaveType, UserInfo,
} from '../../lib/types'
import { ActionBtn, RejectReasonDialog } from '../ui'
import ReturnLeaveDialog from './ReturnLeaveDialog'
import Heatmap from './Heatmap'
import DeptBreakdown from './DeptBreakdown'
import { fmtShort, isoDate } from './leave-format'
import { iconForLeaveType, labelWithEmoji } from './leave-icons'


type TypeKey = 'annual' | 'sick' | 'personal' | 'bereavement' | 'unpaid' | 'maternity' | 'other'

type StatusTab = 'all' | 'pending' | 'urgent' | 'conflict' | 'approved' | 'rejected'

/** `year:2026` is one leave year, starting in the configured leave-year month. */
type DateRange = 'this-month' | 'next-30' | 'next-90' | 'past-month' | 'all-time' | `year:${number}`

/** The leave year a date falls in, named by the calendar year it starts in. */
function leaveYearOf(d: Date, startMonth: number) {
    return d.getMonth() + 1 >= startMonth ? d.getFullYear() : d.getFullYear() - 1
}

/** "2026", or "2026/27" when the leave year does not start in January. */
function leaveYearLabel(year: number, startMonth: number) {
    return startMonth === 1 ? String(year) : `${year}/${String((year + 1) % 100).padStart(2, '0')}`
}

const STATUS_TABS: { value: StatusTab; label: string }[] = [
    { value: 'all', label: 'All' },
    { value: 'pending', label: 'Pending' },
    { value: 'urgent', label: 'Urgent' },
    { value: 'conflict', label: 'Conflicts' },
    { value: 'approved', label: 'Approved' },
    { value: 'rejected', label: 'Rejected' },
]

/* ─── helpers ───────────────────────────────────────────────────────────── */

function leaveTypeKey(name?: string | null): TypeKey {
    const n = (name ?? '').toLowerCase()
    if (n.includes('annual') || n.includes('vacation')) return 'annual'
    if (n.includes('sick')) return 'sick'
    if (n.includes('personal')) return 'personal'
    if (n.includes('bereavement')) return 'bereavement'
    if (n.includes('unpaid')) return 'unpaid'
    if (n.includes('maternity') || n.includes('paternity') || n.includes('parental')) return 'maternity'
    return 'other'
}

/* The DTO sends an empty DepartmentName for a request whose owner has no
   EmployeeProfile (or whose profile has no department). Those requests still have to
   land somewhere in the rollups instead of being silently dropped. */
const NO_DEPARTMENT = 'No department'

function deptOf(leave: AnnualLeave) {
    return leave.departmentName?.trim() ? leave.departmentName : NO_DEPARTMENT
}

function initials(name: string) {
    const parts = (name ?? '').trim().split(/\s+/)
    return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?'
}

function avatarBg(name: string) {
    const palette = ['primary.main', 'success.main', 'warning.main', '#8B5CF6', '#EC4899', '#06B6D4', '#84CC16', 'error.main']
    let hash = 0
    for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0
    return palette[Math.abs(hash) % palette.length]
}

function fmtDateTime(iso: string) {
    const d = new Date(iso)
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) +
        ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

/** A stored leave date as local midnight — leave dates are calendar days, not instants. */
function startOfDay(iso: string) {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
    return new Date(y!, m! - 1, d!)
}

/**
 * "8 Dec", "13 – 14 Jan 2027", "30 Dec 2026 – 2 Jan 2027": the year appears only when
 * it is not this one, so next February's leave no longer reads as last February's.
 */
function fmtRange(startIso: string, endIso: string) {
    const start = startOfDay(startIso)
    const end = startOfDay(endIso)
    const thisYear = new Date().getFullYear()
    const day = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric' })
    const dayMonth = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    const withYear = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    const showYear = start.getFullYear() !== thisYear || end.getFullYear() !== thisYear
    if (start.getTime() === end.getTime()) return showYear ? withYear(start) : dayMonth(start)
    if (start.getFullYear() !== end.getFullYear()) return `${withYear(start)} – ${withYear(end)}`
    if (start.getMonth() === end.getMonth()) return `${day(start)} – ${showYear ? withYear(end) : dayMonth(end)}`
    return `${dayMonth(start)} – ${showYear ? withYear(end) : dayMonth(end)}`
}

function overlaps(a: AnnualLeave, b: AnnualLeave) {
    return a.id !== b.id
        && a.startDate <= b.endDate
        && a.endDate >= b.startDate
        && (isOpenStatus(b.status) || b.status === 'Approved')
}

/* ═══════════════════════════════════════════════════════════════════════ */
/* Main page                                                                */
/* ═══════════════════════════════════════════════════════════════════════ */

const AllLeaveAdminPage = observer(function AllLeaveAdminPage({ user }: { user: UserInfo }) {
    const queryClient = useQueryClient()
    const today = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d }, [])
    const viewer = { isHrAdministrator: isHrAdministrator(user.roles), userId: user.id }

    const [statusTab, setStatusTab] = useState<StatusTab>('all')
    const [deptFilter, setDeptFilter] = useState<string>('all')
    const [typeFilter, setTypeFilter] = useState<string>('all')
    const [dateRange, setDateRange] = useState<DateRange>('all-time')
    const [searchText, setSearchText] = useState('')
    const [selected, setSelected] = useState<Set<string>>(new Set())
    const [expanded, setExpanded] = useState<Set<string>>(new Set())
    const [calMonth, setCalMonth] = useState(today.getMonth())
    const [calYear, setCalYear] = useState(today.getFullYear())
    const [apiError, setApiError] = useState('')
    const [rejectDialog, setRejectDialog] = useState<{ ids: string[]; label: string } | null>(null)
    const [rejectReason, setRejectReason] = useState('')
    const [rejectError, setRejectError] = useState('')
    const [cancelDialog, setCancelDialog] = useState<{ id: string; label: string } | null>(null)
    // HR's Return: the request whose dates and justification are being chosen.
    const [returnTarget, setReturnTarget] = useState<AnnualLeave | null>(null)
    const [cancelReason, setCancelReason] = useState('')
    const [cancelError, setCancelError] = useState('')

    const { data: leaves = [], isLoading } = useQuery({ queryKey: ['annualLeaves'], queryFn: getAnnualLeaves })
    const { data: leaveTypes = [] } = useQuery({ queryKey: ['leaveTypes'], queryFn: getLeaveTypes })
    const { data: profiles = [] } = useQuery({ queryKey: ['employeeProfiles'], queryFn: getEmployeeProfiles })
    // The leave-year start month decides which leave year a first-year joiner's
    // start date falls in, for a type that pro-rates its allowance.
    const { data: settings } = useQuery({ queryKey: ['appSettings'], queryFn: getAppSettings })
    const leaveYearStart = settings?.leaveYearStartMonth ?? 1
    const { data: departmentList = [] } = useQuery({ queryKey: ['departments'], queryFn: getDepartments })
    const { data: histories = [] } = useQuery({ queryKey: ['leaveStatusHistories'], queryFn: getLeaveStatusHistories })
    const { data: holidays = [] } = useQuery({
        queryKey: ['holidays', calYear],
        queryFn: () => getHolidays(calYear),
        staleTime: 60 * 60 * 1000,
    })

    const leaveTypeById = useMemo(() => new Map(leaveTypes.map((lt) => [lt.id, lt])), [leaveTypes])
    const typeOf = (l: AnnualLeave) => (l.leaveTypeId != null ? leaveTypeById.get(l.leaveTypeId) : undefined)

    /* An HR Administrator's page leaves out what is the manager's: a Pending row on a
       type that asks for the manager (isWithManager, mirroring ApprovalStageRule) and
       a rejection the manager made (isManagersRejection — told apart from HR's own
       rejection by the status the history says it came out of). They see such a
       request once the manager has approved it, to cancel it before it starts. The
       conflict map, the calendar and the stat cards still read every row: an absence
       being decided elsewhere still overlaps, and still falls in the month. */
    const isHr = viewer.isHrAdministrator
    const visibleLeaves = useMemo(() => {
        if (!isHr) return leaves
        const hrViewer = { isHrAdministrator: true }
        // The most recent rejection per leave, for the status it came out of.
        const latestRejection = new Map<string, LeaveStatusHistory>()
        for (const h of histories) {
            if (h.newStatus !== 'Rejected') continue
            const prev = latestRejection.get(h.annualLeaveId)
            if (!prev || new Date(h.changedAt) > new Date(prev.changedAt)) latestRejection.set(h.annualLeaveId, h)
        }
        return leaves.filter((l) => {
            const type = l.leaveTypeId != null ? leaveTypeById.get(l.leaveTypeId) : undefined
            return !isWithManager(l, type, hrViewer)
                && !isManagersRejection(l, type, hrViewer, latestRejection.get(l.id)?.oldStatus)
        })
    }, [leaves, leaveTypeById, histories, isHr])
    /* An allowance belongs to a leave type, and Leave Types is where it is set. A
       type that sets none reads as 0, which renders "—". See lib/leave-allowance.ts. */
    const annualAllowance = useMemo(() => annualLeaveAllowance(leaveTypes), [leaveTypes])
    const profileByUserId = useMemo(() => new Map(profiles.map((p) => [p.userId, p])), [profiles])

    /* Detect conflicts (overlapping in same dept, both pending/approved) */
    const conflictMap = useMemo(() => {
        const map = new Map<string, AnnualLeave[]>()
        for (const a of leaves) {
            if (!isOpenStatus(a.status) && a.status !== 'Approved') continue
            const collisions = leaves.filter((b) =>
                deptOf(b) === deptOf(a) && overlaps(a, b)
            )
            if (collisions.length > 0) map.set(a.id, collisions)
        }
        return map
    }, [leaves])

    /* Status histories indexed by leave id (latest with comment) */
    const lastHistory = useMemo(() => {
        const map = new Map<string, LeaveStatusHistory>()
        for (const h of histories) {
            const prev = map.get(h.annualLeaveId)
            if (!prev || new Date(h.changedAt) > new Date(prev.changedAt)) map.set(h.annualLeaveId, h)
        }
        return map
    }, [histories])

    /* Per-leave: detect "urgent" — submitted < 24h before start, and still pending */
    function isUrgent(l: AnnualLeave) {
        if (!isOpenStatus(l.status)) return false
        const start = new Date(l.startDate)
        const created = new Date(l.createdAt)
        return start.getTime() - created.getTime() < 86_400_000 && start.getTime() >= Date.now() - 86_400_000
    }

    const dateWindow = useMemo(() => {
        if (dateRange === 'this-month') {
            return {
                from: new Date(today.getFullYear(), today.getMonth(), 1),
                to: new Date(today.getFullYear(), today.getMonth() + 1, 0),
            }
        }
        if (dateRange === 'next-30' || dateRange === 'next-90') {
            const to = new Date(today); to.setDate(to.getDate() + (dateRange === 'next-30' ? 30 : 90))
            return { from: today, to }
        }
        if (dateRange === 'past-month') {
            const from = new Date(today); from.setDate(from.getDate() - 30)
            return { from, to: today }
        }
        if (dateRange.startsWith('year:')) {
            const year = Number(dateRange.slice(5))
            return { from: new Date(year, leaveYearStart - 1, 1), to: new Date(year + 1, leaveYearStart - 1, 0) }
        }
        return null
    }, [dateRange, today, leaveYearStart])

    /* One option per leave year any visible request touches, newest first, with the
       current year always offered. A request across the boundary lists both years. */
    const yearOptions = useMemo(() => {
        const years = new Set<number>([leaveYearOf(today, leaveYearStart)])
        for (const l of visibleLeaves) {
            const first = leaveYearOf(startOfDay(l.startDate), leaveYearStart)
            const last = leaveYearOf(startOfDay(l.endDate), leaveYearStart)
            for (let y = first; y <= last; y++) years.add(y)
        }
        return Array.from(years).sort((a, b) => b - a)
    }, [visibleLeaves, today, leaveYearStart])

    /* Everything the page reports on: leaves narrowed by type, date range and search,
       but not yet by department or status tab. The department rollup counts against
       this, so its pending column sums to the page's pending total. */
    const inScope = useMemo(() => {
        let out = visibleLeaves.slice()

        if (typeFilter !== 'all') {
            const tid = Number(typeFilter)
            out = out.filter((l) => l.leaveTypeId === tid)
        }

        if (dateWindow) {
            out = out.filter((l) => new Date(l.endDate) >= dateWindow.from && new Date(l.startDate) <= dateWindow.to)
        }

        if (searchText.trim()) {
            const q = searchText.trim().toLowerCase()
            out = out.filter((l) => l.employeeName.toLowerCase().includes(q))
        }

        return out
    }, [visibleLeaves, typeFilter, dateWindow, searchText])

    /* The same scope narrowed to the selected department — what the stat cards and the
       tab badges count, so no number claims more requests than the list can show. */
    const scoped = useMemo(
        () => (deptFilter === 'all' ? inScope : inScope.filter((l) => deptOf(l) === deptFilter)),
        [inScope, deptFilter]
    )

    /* The rows themselves: the scope narrowed by the active status tab. */
    const filtered = useMemo(() => {
        let out = scoped

        if (statusTab === 'pending') out = out.filter((l) => isOpenStatus(l.status))
        else if (statusTab === 'urgent') out = out.filter(isUrgent)
        else if (statusTab === 'conflict') out = out.filter((l) => conflictMap.has(l.id))
        else if (statusTab === 'approved') out = out.filter((l) => l.status === 'Approved')
        else if (statusTab === 'rejected') out = out.filter((l) => l.status === 'Rejected')

        return out.slice().sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    }, [scoped, statusTab, conflictMap])

    /* Counts for the stat cards and tab badges — the same scope as the list, minus the
       status tab (a badge has to advertise the tab you are not on). */
    const counts = useMemo(() => ({
        all: scoped.length,
        pending: scoped.filter((l) => isOpenStatus(l.status)).length,
        approved: scoped.filter((l) => l.status === 'Approved').length,
        rejected: scoped.filter((l) => l.status === 'Rejected').length,
        urgent: scoped.filter(isUrgent).length,
        conflict: scoped.filter((l) => conflictMap.has(l.id)).length,
        /* Distinct requests, not urgent + conflict: one request can be both. */
        attention: scoped.filter((l) => isUrgent(l) || conflictMap.has(l.id)).length,
    }), [scoped, conflictMap])

    /* Stats */
    const daysOffThisMonth = useMemo(() => {
        const m0 = new Date(today.getFullYear(), today.getMonth(), 1)
        const m1 = new Date(today.getFullYear(), today.getMonth() + 1, 0)
        return leaves
            .filter((l) => l.status === 'Approved' && new Date(l.endDate) >= m0 && new Date(l.startDate) <= m1)
            .reduce((sum, l) => sum + l.totalDays, 0)
    }, [leaves, today])

    const onLeaveToday = useMemo(
        () => leaves.filter((l) => l.status === 'Approved' && new Date(l.startDate) <= today && new Date(l.endDate) >= today).length,
        [leaves, today]
    )

    /* Heatmap data — leave count per ISO date in current calendar month */
    const heatmap = useMemo(() => {
        const map = new Map<string, { count: number; people: string[] }>()
        const monthStart = new Date(calYear, calMonth, 1)
        const monthEnd = new Date(calYear, calMonth + 1, 0)
        for (const l of leaves) {
            if (!isOpenStatus(l.status) && l.status !== 'Approved') continue
            const start = new Date(l.startDate); start.setHours(0, 0, 0, 0)
            const end = new Date(l.endDate); end.setHours(23, 59, 59, 999)
            if (end < monthStart || start > monthEnd) continue
            for (let d = new Date(Math.max(start.getTime(), monthStart.getTime())); d <= end && d <= monthEnd; d.setDate(d.getDate() + 1)) {
                const iso = isoDate(d)
                const cur = map.get(iso) ?? { count: 0, people: [] }
                cur.count++
                if (!cur.people.includes(l.employeeName)) cur.people.push(l.employeeName)
                map.set(iso, cur)
            }
        }
        return map
    }, [leaves, calMonth, calYear])

    /* Dept breakdown. Buckets come from profiles *and* from the requests themselves, so
       a request whose owner has no profile shows up under NO_DEPARTMENT instead of
       vanishing from the rollup while still counting towards the totals above. */
    const deptBuckets = useMemo(() => {
        const deptNameById = new Map(departmentList.map((d) => [d.id, d.name]))
        const map = new Map<string, { people: Set<string>; used: number; pending: number; entitled: number }>()
        const bucket = (name: string) => {
            let cur = map.get(name)
            if (!cur) { cur = { people: new Set<string>(), used: 0, pending: 0, entitled: 0 }; map.set(name, cur) }
            return cur
        }

        for (const p of profiles) {
            // A System Administrator genuinely has no department, which is what NO_DEPARTMENT
            // already says — the same bucket a dangling id falls into.
            const cur = bucket(
                (p.departmentId === null ? undefined : deptNameById.get(p.departmentId)) ?? NO_DEPARTMENT)
            cur.people.add(p.userId)
            cur.entitled += employeeAnnualEntitlement(p, annualAllowance)
        }

        /* Usage is the panel's own YTD window, so it reads every leave regardless of filters.
           Only the balance type counts: the bar is drawn against the annual entitlement,
           and a sick day used to fill it as if it had come out of annual leave. */
        const year = today.getFullYear()
        for (const l of leaves) {
            if (l.status !== 'Approved' || new Date(l.startDate).getFullYear() !== year) continue
            const type = l.leaveTypeId != null ? leaveTypeById.get(l.leaveTypeId) : undefined
            if (type && !type.affectsBalance) continue
            const cur = bucket(deptOf(l))
            cur.people.add(l.employeeId)
            cur.used += l.totalDays
        }

        /* Pending reports the page scope, so these numbers sum to the awaiting-review total. */
        for (const l of inScope) {
            if (!isOpenStatus(l.status)) continue
            const cur = bucket(deptOf(l))
            cur.people.add(l.employeeId)
            cur.pending++
        }

        return Array.from(map.entries())
            .map(([name, v]) => ({ name, total: v.people.size, used: v.used, pending: v.pending, entitled: v.entitled }))
            .filter((d) => d.total > 0)
            .sort((a, b) => (
                a.name === NO_DEPARTMENT ? 1 : b.name === NO_DEPARTMENT ? -1 : a.name.localeCompare(b.name)
            ))
    }, [profiles, leaves, inScope, departmentList, today, annualAllowance, leaveTypeById])

    /* A selected department drops the other rows: a row still claiming pending requests
       you cannot see in the list below is the disagreement being fixed here. Widening
       again is the department dropdown's job. */
    const deptStats = useMemo(
        () => (deptFilter === 'all' ? deptBuckets : deptBuckets.filter((d) => d.name === deptFilter)),
        [deptBuckets, deptFilter]
    )

    /* Every department the dropdown needs to offer — taken from the unfiltered buckets,
       so each rollup row's "Filter" link resolves to an option that stays selectable. */
    const departments = useMemo(
        () => Array.from(new Set([...leaves.map(deptOf), ...deptBuckets.map((d) => d.name)])).sort(
            (a, b) => (a === NO_DEPARTMENT ? 1 : b === NO_DEPARTMENT ? -1 : a.localeCompare(b))
        ),
        [leaves, deptBuckets]
    )

    const totalUsed = deptStats.reduce((s, d) => s + d.used, 0)
    const totalAllowance = deptStats.reduce((s, d) => s + d.entitled, 0)

    /* Mutations */
    const approveMut = useMutation({
        mutationFn: (id: string) => updateLeaveStatus(id, 'Approved'),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: ['annualLeaves'] }),
        onError: (err) => setApiError(getApiErrorMessage(err, 'Approval failed.')),
    })
    const rejectMut = useMutation({
        mutationFn: ({ id, comment }: { id: string; comment: string }) => updateLeaveStatus(id, 'Rejected', comment),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['annualLeaves'] })
            void queryClient.invalidateQueries({ queryKey: ['leaveStatusHistories'] })
        },
        onError: (err) => setApiError(getApiErrorMessage(err, 'Rejection failed.')),
    })
    /* The HR Administrator's standing power over an approved request: cancelling it
       before it starts. The server refuses one that has begun (CancellationRule);
       canCancelApproved keeps the button off such rows. */
    const cancelMut = useMutation({
        mutationFn: ({ id, comment }: { id: string; comment: string }) => updateLeaveStatus(id, 'Cancelled', comment),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['annualLeaves'] })
            void queryClient.invalidateQueries({ queryKey: ['leaveStatusHistories'] })
        },
        onError: (err) => setApiError(getApiErrorMessage(err, 'Cancellation failed.')),
    })
    const isWorking = approveMut.isPending || rejectMut.isPending || cancelMut.isPending

    function toggleSelected(id: string) {
        setSelected((prev) => {
            const next = new Set(prev)
            if (next.has(id)) next.delete(id); else next.add(id)
            return next
        })
    }

    function toggleExpanded(id: string) {
        setExpanded((prev) => {
            const next = new Set(prev)
            if (next.has(id)) next.delete(id); else next.add(id)
            return next
        })
    }

    /** Mirrors AttachmentPolicyRule: a Required type's document is checked at approval. */
    function awaitingDocument(l: AnnualLeave) {
        return isAwaitingDocument(l.leaveTypeId != null ? leaveTypeById.get(l.leaveTypeId) : undefined, l.evidenceUrl)
    }

    async function bulkApprove() {
        for (const id of selected) {
            // Skipped rather than attempted: the server would refuse it, and one
            // refusal among a sweep would read as the whole sweep failing.
            const target = leaves.find((l) => l.id === id)
            if (target && awaitingDocument(target)) continue
            if (target && !canDecide(target, viewer, typeOf(target))) continue
            await approveMut.mutateAsync(id).catch(() => {})
        }
        setSelected(new Set())
    }

    function openRejectDialog(leave: AnnualLeave) {
        setRejectDialog({
            ids: [leave.id],
            label: `${leave.employeeName} · ${fmtShort(leave.startDate)} – ${fmtShort(leave.endDate)} · ${leave.totalDays} day${leave.totalDays === 1 ? '' : 's'}`,
        })
        setRejectReason('')
        setRejectError('')
    }

    function openBulkRejectDialog() {
        if (selected.size === 0) return
        setRejectDialog({
            ids: Array.from(selected),
            label: `${selected.size} selected leave request${selected.size === 1 ? '' : 's'}`,
        })
        setRejectReason('')
        setRejectError('')
    }

    function closeRejectDialog() {
        if (rejectMut.isPending) return
        setRejectDialog(null)
        setRejectReason('')
        setRejectError('')
    }

    async function confirmReject() {
        if (!rejectDialog) return
        const trimmed = rejectReason.trim()
        if (trimmed.length === 0) {
            setRejectError('Please provide a reason for rejecting.')
            return
        }
        const ids = rejectDialog.ids
        for (const id of ids) {
            await rejectMut.mutateAsync({ id, comment: trimmed }).catch(() => {})
        }
        if (ids.length > 1) setSelected(new Set())
        setRejectDialog(null)
        setRejectReason('')
        setRejectError('')
    }

    function openCancelDialog(leave: AnnualLeave) {
        setCancelDialog({
            id: leave.id,
            label: `${leave.employeeName} · ${fmtShort(leave.startDate)} – ${fmtShort(leave.endDate)} · ${leave.totalDays} day${leave.totalDays === 1 ? '' : 's'}`,
        })
        setCancelReason('')
        setCancelError('')
    }

    function closeCancelDialog() {
        if (cancelMut.isPending) return
        setCancelDialog(null)
        setCancelReason('')
        setCancelError('')
    }

    async function confirmCancel() {
        if (!cancelDialog) return
        const trimmed = cancelReason.trim()
        if (trimmed.length === 0) {
            setCancelError('Please provide a reason for cancelling.')
            return
        }
        await cancelMut.mutateAsync({ id: cancelDialog.id, comment: trimmed }).catch(() => {})
        setCancelDialog(null)
        setCancelReason('')
        setCancelError('')
    }

    function navMonth(delta: number) {
        let m = calMonth + delta, y = calYear
        if (m < 0) { m = 11; y-- } else if (m > 11) { m = 0; y++ }
        setCalMonth(m); setCalYear(y)
    }

    if (isLoading) {
        return <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress size={28} /></Box>
    }

    const pending = filtered.filter((l) => isOpenStatus(l.status))
    const decided = filtered.filter((l) => !isOpenStatus(l.status))
    /* Decided rows read in two groups, each in date order rather than filing order:
       approved leave still to come (or running now) soonest first — the rows HR may
       still cancel — then everything over or closed, most recent first. */
    const byStart = (a: AnnualLeave, b: AnnualLeave) => a.startDate.localeCompare(b.startDate)
    const upcomingApproved = decided
        .filter((l) => l.status === 'Approved' && startOfDay(l.endDate) >= today)
        .sort(byStart)
    const pastDecided = decided
        .filter((l) => !(l.status === 'Approved' && startOfDay(l.endDate) >= today))
        .sort((a, b) => byStart(b, a))
    // What this viewer can act on — a request with the manager, or their own, waits for someone else.
    const toDecide = visibleLeaves.filter((l) => isOpenStatus(l.status) && canDecide(l, viewer, typeOf(l))).length
    const filtersActive = deptFilter !== 'all' || typeFilter !== 'all' || dateRange !== 'all-time' || searchText.trim() !== ''
    const clearFilters = () => {
        setDeptFilter('all'); setTypeFilter('all'); setDateRange('all-time'); setSearchText('')
    }
    const decidedCount = (status: AnnualLeave['status']) => decided.filter((l) => l.status === status).length
    const pendingUrgent = pending.filter(isUrgent).length
    const pendingConflict = pending.filter((l) => conflictMap.has(l.id)).length
    const showHeatmapAlert = Array.from(heatmap.entries())
        .map(([iso, v]) => ({ iso, ...v }))
        .filter((d) => d.count >= 3)
        .sort((a, b) => b.count - a.count)[0]

    return (
        <Box>
            {apiError && (
                <Alert severity="error" onClose={() => setApiError('')} sx={{ mb: 2 }}>{apiError}</Alert>
            )}

            {/* What needs doing, in one sentence, before any of the figures. */}
            <Box sx={{ fontSize: 13, color: 'text.secondary', mb: '12px' }}>
                {toDecide === 0
                    ? 'Nothing is waiting for your decision — you are all caught up.'
                    : `${toDecide} leave ${toDecide === 1 ? 'request is' : 'requests are'} waiting for your decision. Click a row to see the reason, cover and history.`}
            </Box>

            {/* Summary stats */}
            <Box sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' },
                gap: '12px', mb: '14px',
            }}>
                <StatCard label="Awaiting review" value={String(counts.pending)} tone="warning"
                          icon={<HourglassEmptyRoundedIcon />} sub={counts.pending === 1 ? 'request pending' : 'requests pending'} />
                <StatCard label="Need attention" value={String(counts.attention)} tone="error"
                          icon={<WarningAmberRoundedIcon />} sub={`${counts.urgent} urgent · ${counts.conflict} conflicts`} />
                <StatCard label="Days off this month" value={String(daysOffThisMonth)} tone="primary"
                          icon={<EventRoundedIcon />} sub="approved, all departments" />
                <StatCard label="On leave today" value={String(onLeaveToday)} tone="success"
                          icon={<BeachAccessRoundedIcon />} sub={onLeaveToday === 1 ? 'person out today' : 'people out today'} />
            </Box>

            {/* Dept breakdown */}
            <DeptBreakdown stats={deptStats} totalUsed={totalUsed} totalAllowance={totalAllowance} onFilter={(d) => setDeptFilter(d)} />

            {/* Bulk action bar */}
            {selected.size > 0 && (
                <BulkBar
                    count={selected.size}
                    onClear={() => setSelected(new Set())}
                    onApprove={() => void bulkApprove()}
                    onReject={openBulkRejectDialog}
                    disabled={isWorking}
                />
            )}

            {/* Status tabs. Not for an HR Administrator: their page already holds only
                what is theirs — the rows with HR above, the approved ones below — so a
                Pending/Urgent/Conflicts/Rejected split is mostly zeros. */}
            {!isHr && (
                <Box sx={{ mb: '14px' }}>
                    <StatusFilter
                        value={statusTab}
                        onChange={setStatusTab}
                        options={STATUS_TABS.map((tab) => ({
                            ...tab,
                            count: counts[tab.value],
                            urgent: tab.value === 'pending' || tab.value === 'urgent' || tab.value === 'conflict',
                        }))}
                    />
                </Box>
            )}

            {/* Filter toolbar */}
            <Box sx={{
                bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '10px',
                p: '10px 12px', display: 'flex', gap: '10px', flexWrap: 'wrap',
                alignItems: 'center', mb: '14px',
            }}>
                <Box sx={{ flex: 1, minWidth: 180, position: 'relative' }}>
                    <SearchRoundedIcon aria-hidden sx={{
                        position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)',
                        fontSize: 18, color: 'text.disabled', pointerEvents: 'none',
                    }} />
                    <Box
                        component="input"
                        type="search"
                        aria-label="Search by name"
                        placeholder="Search by name…"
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
                <SelectFilter value={deptFilter} onChange={setDeptFilter} options={[
                    { value: 'all', label: 'All departments' },
                    ...departments.map((d) => ({ value: d, label: d })),
                ]} />
                <SelectFilter value={typeFilter} onChange={setTypeFilter} options={[
                    { value: 'all', label: 'All leave types' },
                    ...leaveTypes.filter((lt) => lt.isActive).map((lt) => ({ value: String(lt.id), label: labelWithEmoji(lt.name) })),
                ]} />
                <SelectFilter value={dateRange} onChange={(v) => setDateRange(v as DateRange)} options={[
                    { value: 'this-month', label: 'This month' },
                    { value: 'next-30', label: 'Next 30 days' },
                    { value: 'next-90', label: 'Next 90 days' },
                    { value: 'past-month', label: 'Past month' },
                    { value: 'all-time', label: 'All time' },
                    ...yearOptions.map((y) => ({ value: `year:${y}`, label: leaveYearLabel(y, leaveYearStart) })),
                ]} />
                {filtersActive && (
                    <Box
                        component="button"
                        type="button"
                        onClick={clearFilters}
                        sx={{
                            border: 'none', background: 'none', font: 'inherit', cursor: 'pointer',
                            fontSize: 12, fontWeight: 600, color: 'primary.main', px: '4px',
                            '&:hover': { textDecoration: 'underline' },
                        }}
                    >
                        Clear filters
                    </Box>
                )}
                {/* The rows below, in their on-screen order, so the file matches the filters. */}
                <Box
                    component="button"
                    type="button"
                    disabled={filtered.length === 0}
                    onClick={() => downloadCsv(
                        leavesToCsv([...pending, ...upcomingApproved, ...pastDecided], leaveTypeById, histories),
                        `leave-requests-${isoDate(today)}.csv`,
                    )}
                    sx={{
                        ml: 'auto', bgcolor: 'transparent', color: 'primary.main',
                        border: '1px solid', borderColor: 'primary.main', borderRadius: '6px',
                        px: '12px', py: '6px', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer',
                        '&:hover:not(:disabled)': { bgcolor: softBg('primary') },
                        '&:disabled': { opacity: 0.5, cursor: 'default' },
                    }}
                >
                    ⤓ Export CSV
                </Box>
            </Box>

            {/* Pending section */}
            {pending.length > 0 && (
                <SectionHeader title="Awaiting review" tone="warning" subtitle={`${pending.length} request${pending.length === 1 ? '' : 's'}`}
                               meta={[
                                   pendingUrgent > 0 ? `${pendingUrgent} urgent` : null,
                                   pendingConflict > 0 ? `${pendingConflict} with overlaps` : null,
                               ].filter(Boolean).join(' · ') || undefined} />
            )}
            {pending.map((l) => (
                <LeaveRow
                    key={l.id}
                    leave={l}
                    leaveTypeById={leaveTypeById}
                    profile={profileByUserId.get(l.employeeId)}
                    leaveYearStartMonth={settings?.leaveYearStartMonth ?? 1}
                    viewer={viewer}
                    isExpanded={expanded.has(l.id)}
                    isSelected={selected.has(l.id)}
                    isUrgent={isUrgent(l)}
                    conflicts={conflictMap.get(l.id)}
                    history={histories.filter((h) => h.annualLeaveId === l.id).sort((a, b) => new Date(a.changedAt).getTime() - new Date(b.changedAt).getTime())}
                    lastHistory={lastHistory.get(l.id)}
                    leaves={leaves}
                    onToggleExpand={() => toggleExpanded(l.id)}
                    onToggleSelect={() => toggleSelected(l.id)}
                    onApprove={() => approveMut.mutate(l.id)}
                    onReject={() => openRejectDialog(l)}
                    onReturn={isHr ? () => setReturnTarget(l) : undefined}
                    disabled={isWorking}
                />
            ))}

            {/* Decided: approved leave still to come, then the history. */}
            {([
                {
                    key: 'upcoming', rows: upcomingApproved,
                    title: 'Approved · upcoming', tone: 'success' as const,
                    meta: isHr ? 'Can be cancelled until the leave starts' : undefined,
                },
                {
                    key: 'past', rows: pastDecided,
                    title: 'Past & closed', tone: 'neutral' as const,
                    meta: [
                        decidedCount('Approved') - upcomingApproved.length > 0 ? `${decidedCount('Approved') - upcomingApproved.length} approved` : null,
                        decidedCount('Rejected') > 0 ? `${decidedCount('Rejected')} rejected` : null,
                        decidedCount('Cancelled') > 0 ? `${decidedCount('Cancelled')} cancelled` : null,
                    ].filter(Boolean).join(' · ') || undefined,
                },
            ]).filter((s) => s.rows.length > 0).map((section) => (
                <Box key={section.key}>
                <SectionHeader title={section.title} tone={section.tone}
                               subtitle={`${section.rows.length} request${section.rows.length === 1 ? '' : 's'}`}
                               meta={section.meta} />
            {section.rows.map((l) => (
                <LeaveRow
                    key={l.id}
                    leave={l}
                    leaveTypeById={leaveTypeById}
                    profile={profileByUserId.get(l.employeeId)}
                    leaveYearStartMonth={settings?.leaveYearStartMonth ?? 1}
                    viewer={viewer}
                    isExpanded={expanded.has(l.id)}
                    isSelected={false}
                    isUrgent={false}
                    conflicts={conflictMap.get(l.id)}
                    history={histories.filter((h) => h.annualLeaveId === l.id).sort((a, b) => new Date(a.changedAt).getTime() - new Date(b.changedAt).getTime())}
                    lastHistory={lastHistory.get(l.id)}
                    leaves={leaves}
                    onToggleExpand={() => toggleExpanded(l.id)}
                    onToggleSelect={() => toggleSelected(l.id)}
                    onApprove={() => approveMut.mutate(l.id)}
                    onReject={() => openRejectDialog(l)}
                    onCancel={() => openCancelDialog(l)}
                    canCancel={isHr && l.employeeId !== user.id && canCancelApproved(l, today)}
                    disabled={isWorking}
                    hideCheckbox
                />
            ))}
                </Box>
            ))}

            {filtered.length === 0 && (
                <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '10px' }}>
                    {filtersActive ? (
                        <EmptyQueue title="Nothing matches these filters" body="Try another department, leave type or date range, or clear the filters." />
                    ) : (
                        <EmptyQueue success title="All caught up" body="There are no leave requests to review." />
                    )}
                </Box>
            )}

            {/* Heatmap calendar. Below the queue on purpose: it is a month-at-a-glance
                overview, while the rows above are the only place leave gets approved. */}
            <Heatmap
                month={calMonth}
                year={calYear}
                heatmap={heatmap}
                holidays={new Map(holidays.map((h) => [h.date.slice(0, 10), h.localName || h.englishName]))}
                today={today}
                onNav={navMonth}
                alert={showHeatmapAlert}
            />

            <ReturnLeaveDialog leave={returnTarget} onClose={() => setReturnTarget(null)} />

            {/* Reject reason dialog */}
            <RejectReasonDialog
                open={rejectDialog !== null}
                title={rejectDialog && rejectDialog.ids.length > 1 ? 'Reject selected requests' : 'Reject leave request'}
                label={rejectDialog?.label ?? ''}
                reason={rejectReason}
                error={rejectError}
                isPending={rejectMut.isPending}
                onReasonChange={(value) => {
                    setRejectReason(value)
                    if (rejectError) setRejectError('')
                }}
                onClose={closeRejectDialog}
                onConfirm={() => void confirmReject()}
            />

            {/* Cancel reason dialog — an approved leave, before it starts */}
            <RejectReasonDialog
                open={cancelDialog !== null}
                title="Cancel approved leave"
                label={cancelDialog?.label ?? ''}
                reason={cancelReason}
                error={cancelError}
                isPending={cancelMut.isPending}
                onReasonChange={(value) => {
                    setCancelReason(value)
                    if (cancelError) setCancelError('')
                }}
                onClose={closeCancelDialog}
                onConfirm={() => void confirmCancel()}
                confirmLabel="Confirm Cancel"
                busyLabel="Cancelling…"
                placeholder="Reason for cancelling (required)"
            />
        </Box>
    )
})

export default AllLeaveAdminPage

/* ═══════════════════════════════════════════════════════════════════════ */
/* Subcomponents                                                            */
/* ═══════════════════════════════════════════════════════════════════════ */

/* Label, value, caption — three children, in that order (the tests read a card by
   that shape). The tone colours the value and the icon chip only while the value is
   above zero: a 0 in red reads as an alarm about nothing. */
function StatCard({ label, value, sub, tone, icon }: {
    label: string
    value: string
    sub: string
    tone: SemanticPalette
    icon: React.ReactNode
}) {
    const lit = Number(value) > 0
    return (
        <Box sx={{
            bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider',
            borderRadius: '10px', p: '14px 16px',
        }}>
            <Box sx={{ fontSize: 11.5, fontWeight: 600, color: 'text.secondary', mb: '8px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Box component="span" aria-hidden sx={{
                    width: 24, height: 24, borderRadius: '7px', flexShrink: 0,
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    bgcolor: lit ? softBg(tone) : 'action.hover', color: lit ? `${tone}.dark` : 'text.disabled',
                    '& svg': { fontSize: 15 },
                }}>{icon}</Box>
                {label}
            </Box>
            <Box sx={{ fontSize: 24, fontWeight: 700, color: lit ? `${tone}.dark` : 'text.primary', lineHeight: 1 }}>{value}</Box>
            <Box sx={{ fontSize: 11.5, color: 'text.secondary', mt: '6px' }}>{sub}</Box>
        </Box>
    )
}

function BulkBar({ count, onClear, onApprove, onReject, disabled }: {
    count: number; onClear: () => void; onApprove: () => void; onReject: () => void; disabled: boolean
}) {
    return (
        <Box sx={{
            position: 'sticky', top: 0, zIndex: 5,
            bgcolor: 'background.paper', color: 'text.primary',
            border: '1px solid', borderColor: 'divider',
            borderRadius: '10px',
            p: '10px 14px', display: 'flex', alignItems: 'center', gap: '14px',
            mb: '14px', flexWrap: 'wrap',
        }}>
            <Box sx={{ fontSize: 13 }}>
                <Box component="strong">{count}</Box> leave request{count === 1 ? '' : 's'} selected
            </Box>
            <Box sx={{ ml: 'auto', display: 'flex', gap: '8px' }}>
                <Box
                    component="button"
                    onClick={onClear}
                    disabled={disabled}
                    sx={{
                        bgcolor: 'transparent', color: 'text.primary', border: '1px solid', borderColor: 'divider',
                        px: '12px', py: '5px', borderRadius: '6px', fontSize: 12, fontWeight: 500,
                        cursor: 'pointer', fontFamily: 'inherit',
                        '&:hover:not(:disabled)': { bgcolor: 'action.hover' },
                        '&:disabled': { opacity: 0.5 },
                    }}
                >Clear</Box>
                <Box
                    component="button"
                    onClick={onApprove}
                    disabled={disabled}
                    sx={{
                        bgcolor: 'success.main', color: '#fff', border: 'none',
                        px: '14px', py: '6px', borderRadius: '6px', fontSize: 12, fontWeight: 600,
                        cursor: 'pointer', fontFamily: 'inherit',
                        '&:hover:not(:disabled)': { bgcolor: 'success.dark' },
                        '&:disabled': { opacity: 0.5 },
                    }}
                >✓ Approve Selected</Box>
                <Box
                    component="button"
                    onClick={onReject}
                    disabled={disabled}
                    sx={{
                        bgcolor: 'error.main', color: '#fff', border: 'none',
                        px: '14px', py: '6px', borderRadius: '6px', fontSize: 12, fontWeight: 600,
                        cursor: 'pointer', fontFamily: 'inherit',
                        '&:hover:not(:disabled)': { bgcolor: 'error.dark' },
                        '&:disabled': { opacity: 0.5 },
                    }}
                >✕ Reject Selected</Box>
            </Box>
        </Box>
    )
}

function SelectFilter({ value, onChange, options }: {
    value: string
    onChange: (v: string) => void
    options: { value: string; label: string }[]
}) {
    return (
        <Box
            component="select"
            value={value}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => onChange(e.target.value)}
            sx={{
                fontSize: 12, fontFamily: 'inherit', p: '7px 10px',
                border: '1px solid', borderColor: 'divider', borderRadius: '6px',
                color: 'text.primary', bgcolor: 'background.paper', outline: 'none', cursor: 'pointer',
                '&:focus': { borderColor: 'primary.main' },
            }}
        >
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Box>
    )
}

function SectionHeader({ title, subtitle, meta, tone }: {
    title: string; subtitle?: string; meta?: string; tone: 'warning' | 'success' | 'neutral'
}) {
    return (
        <Box sx={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            mt: '18px', mx: '4px', mb: '10px', flexWrap: 'wrap', gap: '6px',
        }}>
            <Box>
                <Box sx={{
                    fontSize: 12, fontWeight: 600, color: 'text.primary',
                    textTransform: 'uppercase', letterSpacing: '0.05em',
                    display: 'flex', alignItems: 'center', gap: '8px',
                }}>
                    <Box component="span" aria-hidden sx={{
                        width: 8, height: 8, borderRadius: '50%', flexShrink: 0,
                        bgcolor: tone === 'neutral' ? 'text.disabled' : `${tone}.main`,
                    }} />
                    {title}
                    {subtitle && <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500, ml: '8px' }}>· {subtitle}</Box>}
                </Box>
            </Box>
            {meta && <Box sx={{ fontSize: 11, color: 'text.secondary' }}>{meta}</Box>}
        </Box>
    )
}

function LeaveRow({
    leave, leaveTypeById, profile, leaveYearStartMonth, viewer, isExpanded, isSelected, isUrgent,
    conflicts, history, lastHistory, leaves,
    onToggleExpand, onToggleSelect, onApprove, onReject, onReturn, onCancel, canCancel, disabled, hideCheckbox,
}: {
    leave: AnnualLeave
    leaveTypeById: Map<number, LeaveType>
    profile?: EmployeeProfile
    leaveYearStartMonth: number
    viewer: ApprovalViewer
    isExpanded: boolean
    isSelected: boolean
    isUrgent: boolean
    conflicts?: AnnualLeave[]
    history: LeaveStatusHistory[]
    lastHistory?: LeaveStatusHistory
    leaves: AnnualLeave[]
    onToggleExpand: () => void
    onToggleSelect: () => void
    onApprove: () => void
    onReject: () => void
    /** HR's Return — narrower dates and a justification back to the employee; offered where `canReturn` holds. */
    onReturn?: () => void
    /** Cancel an approved leave before it starts — the HR Administrator's, offered only while `canCancel`. */
    onCancel?: () => void
    canCancel?: boolean
    disabled: boolean
    hideCheckbox?: boolean
}) {
    const leaveType = leave.leaveTypeId != null ? leaveTypeById.get(leave.leaveTypeId) : undefined
    const typeName = leaveType?.name ?? (leave.leaveTypeId != null ? undefined : 'Annual')
    const typeKey = leaveTypeKey(typeName)
    const isPending = isOpenStatus(leave.status)
    const decidable = canDecide(leave, viewer, leaveType)
    const returnable = !!onReturn && canReturn(leave, viewer, leaveType)
    /* Mirrors AttachmentPolicyRule, which refuses the approval outright: a Required
       type's document is checked when the request is approved, not when it is
       filed, so a pending row can be waiting on one. Reject stays available. */
    const awaitingDocument = isPending && isAwaitingDocument(leaveType, leave.evidenceUrl)
    const hasConflict = !!conflicts && conflicts.length > 0

    // Nominated cover, shown in whichever coverage block renders below.
    const delegateLine = leave.delegateName ? (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: '8px', mt: '8px', pt: '8px', borderTop: '1px dashed', borderTopColor: 'divider' }}>
            <Box sx={{
                width: 26, height: 26, borderRadius: '50%',
                bgcolor: avatarBg(leave.delegateName), color: '#fff',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 10, fontWeight: 600, flexShrink: 0,
            }}>{initials(leave.delegateName)}</Box>
            <Box sx={{ minWidth: 0, flex: 1 }}>
                <Box sx={{ fontSize: 12, fontWeight: 500, color: 'text.primary' }}>{leave.delegateName}</Box>
                <Box sx={{ fontSize: 10, color: 'text.secondary' }}>Nominated to cover</Box>
                {/* The handover left for them, which they get by email at approval. */}
                {leave.coverageNote && (
                    <Box sx={{ fontSize: 11, color: 'text.secondary', mt: '4px', lineHeight: 1.4 }}>{leave.coverageNote}</Box>
                )}
                {leave.coverageAttachmentUrl && (
                    <Box
                        component="a"
                        href={resolveFileUrl(leave.coverageAttachmentUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        sx={{ display: 'inline-block', fontSize: 11, color: 'primary.main', mt: '4px' }}
                    >
                        📎 Handover document
                    </Box>
                )}
            </Box>
        </Box>
    ) : null
    const accent = isUrgent ? 'error.main' : hasConflict ? 'warning.main'
        : leave.status === 'AwaitingHrApproval' ? 'info.main'
        : isPending ? 'warning.main'
        : leave.status === 'Approved' ? 'success.main'
        : leave.status === 'Rejected' ? 'error.main' : 'text.disabled'

    /* Balance computation. A request is measured against its *own* leave type's
       allowance — a sick day comes out of the sick allowance, not the annual one — so
       only same-type usage counts towards it. */
    /* The year the request falls in. A request for next January used to be quoted
       against this year's usage, so every row of one person read the same figure
       whichever year it was in. */
    const thisYear = new Date().getFullYear()
    const requestYear = startOfDay(leave.startDate).getFullYear()
    const otherYear = requestYear !== thisYear
    const usedThisYear = useMemo(() => leaves
        .filter((l) =>
            l.employeeId === leave.employeeId
            && l.leaveTypeId === leave.leaveTypeId
            && l.status === 'Approved'
            && startOfDay(l.startDate).getFullYear() === requestYear)
        .reduce((sum, l) => sum + l.totalDays, 0),
    [leaves, leave.employeeId, leave.leaveTypeId, requestYear])

    // For a type that pro-rates its allowance, this year's figure for a first-year
    // joiner; the server does not enforce non-balance allowances, so the mirror in
    // lib/leave-allowance.ts is what scales it here. Another year is quoted at the
    // type's full allowance — or, for annual leave next year, the server's own
    // next-year figure, which carries this year's unused days in.
    const entitlement = !otherYear
        ? allowanceForRequest(leaveType, profile, { employmentStartDate: profile?.employmentStartDate, leaveYearStartMonth })
        : requestYear === thisYear + 1 && leaveType?.affectsBalance && profile?.nextYearEntitlement != null
            ? profile.nextYearEntitlement
            : allowanceForLeaveType(leaveType)
    const balAfter = entitlement - usedThisYear - (isOpenStatus(leave.status) ? leave.totalDays : 0)
    const balPct = entitlement > 0 ? Math.min(100, (usedThisYear / entitlement) * 100) : 0
    const fillColor = balPct >= 95 ? 'error.main' : balPct >= 80 ? 'warning.main' : 'success.main'

    /* The figure above is this type's own allowance. Two things about it are worth
       spelling out on hover rather than leaving an admin to reconcile numbers across
       pages: an entitlement that overrides what Leave Types says for annual leave, and
       a type that is not deducted from the pooled balance the API enforces. */
    const typeAllowance = allowanceForLeaveType(leaveType)
    const allowanceUnit = leaveType?.allowanceUnit?.trim() || 'days/year'

    /* A per-child type (paternity leave in practice) has no per-employee-per-year
       allowance at all — `defaultAllowance` is 0 on purpose, since the real budget is
       per child ("18 weeks per child, capped at 5 per child per year"). `entitlement`
       above is therefore 0 for these rows, which would otherwise read as "has no
       allowance on record" and drive a used-of-entitlement bar pinned at empty. One bar
       cannot express a per-child budget, so this path quotes the per-child policy
       instead and the render below skips the bar entirely for it. */
    const isPerChildLeaveType = !!leaveType?.perChildEntitlement
    const balanceTitle = isPerChildLeaveType
        ? `${typeName ?? 'Leave'}: ${describeAllowance(leaveType)} — tracked per child, not a per-employee balance`
        : entitlement <= 0
            ? `${typeName ?? 'This leave type'} has no allowance on record`
            : [
                `${typeName ?? 'Leave'}: ${usedThisYear} of ${entitlement} ${allowanceUnit} used ${otherYear ? `in ${requestYear}` : 'this year'}`,
                // A figure below the type's own allowance is one of two things: this
                // year's pro-rating for a first-year joiner, or (for annual leave on a
                // database that predates "leave is configured once") a per-person
                // entitlement. Say which, since an admin reconciling the two pages
                // needs to know whether the difference expires at year end.
                entitlement !== typeAllowance && !otherYear
                    ? leaveType?.proRateFirstYear
                        ? `Pro-rated for the first year from ${typeAllowance} ${allowanceUnit}`
                        : `Leave Types says ${typeAllowance} ${allowanceUnit} — overridden for this employee`
                    : null,
                leaveType && !leaveType.affectsBalance
                    ? 'Tracked separately — not deducted from the annual balance'
                    : null,
            ].filter(Boolean).join(' · ')

    // "Past" said nothing about whether the leave was over or still running.
    const timing = leaveTiming(leave.startDate, leave.endDate)
    const timingColor = isPending && timing.tone ? `${timing.tone}.dark` : 'text.secondary'
    // A stored placeholder dash is no more a reason than an empty field.
    const reason = leave.reason && !/^[\s—–-]*$/.test(leave.reason) ? leave.reason : null
    const decidedBy = !isPending && lastHistory ? lastHistory.changedByUserName : null

    return (
        <Box sx={{
            bgcolor: isSelected ? softBg('primary') : 'background.paper',
            border: '1px solid',
            borderColor: isSelected ? 'primary.main' : 'divider',
            borderLeft: '3px solid',
            borderLeftColor: accent,
            borderRadius: '10px', mb: '8px',
        }}>
            <Box
                onClick={onToggleExpand}
                sx={{
                    display: 'grid',
                    gridTemplateColumns: {
                        xs: '24px 1fr auto',
                        md: '24px 220px 120px 200px 150px 130px auto',
                    },
                    gap: '12px', alignItems: 'center',
                    p: '14px 16px', cursor: 'pointer',
                    '&:hover': { bgcolor: isSelected ? softBg('primary') : 'action.hover' },
                }}
            >
                {hideCheckbox ? <Box /> : (
                    <Box
                        component="input"
                        type="checkbox"
                        checked={isSelected}
                        disabled={!decidable}
                        onChange={onToggleSelect}
                        onClick={(e: React.MouseEvent) => e.stopPropagation()}
                        sx={{
                            cursor: decidable ? 'pointer' : 'not-allowed',
                            width: 16, height: 16,
                            accentColor: 'primary.main',
                            opacity: decidable ? 1 : 0.3,
                        }}
                    />
                )}

                {/* Person */}
                <Box sx={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                    <Box sx={{
                        width: 36, height: 36, borderRadius: '50%',
                        bgcolor: avatarBg(leave.employeeName), color: '#fff',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: 12, fontWeight: 600, flexShrink: 0,
                    }}>{initials(leave.employeeName)}</Box>
                    <Box sx={{ minWidth: 0 }}>
                        <Box sx={{ fontSize: 13, fontWeight: 600, color: 'text.primary', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {leave.employeeName}
                        </Box>
                        <Box sx={{ display: 'inline-block', mt: '2px', bgcolor: softBg('info'), color: 'info.dark', borderRadius: '4px', px: '6px', py: '1px', fontSize: 10, fontWeight: 500 }}>
                            {leave.departmentName || '—'}
                        </Box>
                    </Box>
                </Box>

                {/* Type pill */}
                <Box sx={{ display: { xs: 'none', md: 'block' } }}>
                    <Box component="span" sx={{
                        display: 'inline-flex', alignItems: 'center', gap: '4px',
                        bgcolor: typeColors[typeKey].bg, color: typeColors[typeKey].fg,
                        fontSize: 11, fontWeight: 500, px: '8px', py: '3px',
                        borderRadius: '12px', whiteSpace: 'nowrap',
                    }}>
                        {iconForLeaveType(typeName, leaveType?.icon)}{typeName ?? '—'}
                    </Box>
                </Box>

                {/* Dates */}
                <Box sx={{ display: { xs: 'none', md: 'block' }, minWidth: 0 }}>
                    <Box sx={{ fontSize: 12, color: 'text.primary', fontWeight: 600 }}>
                        {fmtRange(leave.startDate, leave.endDate)}
                        <Box component="span" sx={{
                            display: 'inline-block', ml: '6px', bgcolor: 'action.hover',
                            color: 'text.primary', px: '6px', py: '1px', borderRadius: '8px',
                            fontSize: 10, fontWeight: 500,
                        }}>{leave.totalDays} {leave.totalDays === 1 ? 'day' : 'days'}</Box>
                    </Box>
                    <Box sx={{ fontSize: 10.5, color: 'text.secondary', mt: '3px' }}>
                        <Box component="span" sx={{ color: timingColor, fontWeight: isPending && timing.tone ? 600 : 400 }}>{timing.text}</Box>
                        {isUrgent && <Box component="span" sx={{ color: 'error.dark', ml: '6px' }}>· ⚠ urgent</Box>}
                        {hasConflict && <Box component="span" sx={{ color: 'warning.dark', ml: '6px' }}>· ⚠ {conflicts!.length} overlap{conflicts!.length === 1 ? '' : 's'}</Box>}
                        {leave.evidenceUrl && <Box component="span" sx={{ ml: '6px' }}>· 📎</Box>}
                    </Box>
                </Box>

                {/* Balance — for this request's leave type, not a pooled annual figure */}
                <Box sx={{ display: { xs: 'none', md: 'block' } }} title={balanceTitle}>
                    {isPerChildLeaveType ? (
                        // Per-child budget: no used-of-entitlement bar, no "no allowance on
                        // record" — quote the per-child policy instead (see comment above).
                        <>
                            <Box sx={{ fontSize: 11, color: 'text.secondary' }}>{describeAllowance(leaveType)}</Box>
                            <Box sx={{ fontSize: 10, color: 'text.disabled', mt: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                per child, not per employee
                            </Box>
                        </>
                    ) : entitlement > 0 ? (
                        <>
                            <Box sx={{ fontSize: 11, color: 'text.secondary' }}>{usedThisYear}/{entitlement} used</Box>
                            <Box sx={{ height: 4, bgcolor: 'action.hover', borderRadius: '2px', overflow: 'hidden', mt: '4px' }}>
                                <Box sx={{ height: '100%', bgcolor: fillColor, width: `${balPct}%` }} />
                            </Box>
                            <Box sx={{ fontSize: 10, color: 'text.secondary', mt: '4px' }}>
                                <Box component="span" sx={{
                                    fontWeight: 600,
                                    color: balAfter < 0 ? 'error.main' : balAfter <= 3 ? 'warning.main' : 'text.primary',
                                }}>{balAfter}</Box> {isPending ? 'left after' : 'left'}
                            </Box>
                            <Box sx={{ fontSize: 10, color: 'text.disabled', mt: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {typeName ?? 'leave'} allowance{otherYear ? `, ${requestYear}` : ''}
                            </Box>
                        </>
                    ) : (
                        <Box sx={{ fontSize: 11, color: 'text.disabled' }}>—</Box>
                    )}
                </Box>

                {/* Outcome for a decided row (the ✓/✕ used to read a cancellation as a
                    rejection); when it was asked for, for a pending one. */}
                <Box sx={{ display: { xs: 'none', md: 'block' }, fontSize: 11, color: 'text.secondary', minWidth: 0 }}>
                    {isPending ? (
                        <>
                            <Box sx={{ fontWeight: 600, color: 'text.primary' }} title={exactDateTime(leave.createdAt)}>
                                {relativeDayLabel(leave.createdAt)}
                            </Box>
                            <Box sx={{ mt: '2px' }}>requested</Box>
                        </>
                    ) : (
                        <>
                            <OutcomeChip status={leave.status} />
                            {decidedBy && (
                                <Box sx={{ mt: '4px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    by {decidedBy}
                                </Box>
                            )}
                        </>
                    )}
                </Box>

                {/* Actions */}
                <Box
                    onClick={(e: React.MouseEvent) => e.stopPropagation()}
                    sx={{ display: 'flex', gap: '6px', justifyContent: 'flex-end', flexShrink: 0 }}
                >
                    {isPending ? (
                        decidable ? (
                            <>
                                {awaitingDocument && (
                                    <Box component="span" sx={{
                                        alignSelf: 'center', fontSize: 11, color: 'warning.dark',
                                        bgcolor: softBg('warning'), border: '1px solid', borderColor: 'warning.main',
                                        borderRadius: '10px', px: '8px', py: '2px', whiteSpace: 'nowrap',
                                    }}>📎 Awaiting document</Box>
                                )}
                                {returnable ? (
                                    /* HR's order, as asked for: Return, Approve, Reject. */
                                    <>
                                        <ActionBtn variant="ghost" onClick={onReturn} disabled={disabled}>Return</ActionBtn>
                                        <ActionBtn variant="success" onClick={onApprove} disabled={disabled || awaitingDocument}>
                                            {approveButtonLabel(approveOutcome(leave, leaveType, viewer))}
                                        </ActionBtn>
                                        <ActionBtn variant="danger" onClick={onReject} disabled={disabled}>Reject</ActionBtn>
                                    </>
                                ) : (
                                    /* Reject before Approve, the way the manager's queues
                                       read: the positive action last, where the eye ends. */
                                    <>
                                        <ActionBtn variant="danger" onClick={onReject} disabled={disabled}>Reject</ActionBtn>
                                        <ActionBtn variant="success" onClick={onApprove} disabled={disabled || awaitingDocument}>
                                            {approveButtonLabel(approveOutcome(leave, leaveType, viewer))}
                                        </ActionBtn>
                                    </>
                                )}
                            </>
                        ) : (
                            <Box component="span" sx={{
                                alignSelf: 'center', fontSize: 11, color: 'info.dark',
                                bgcolor: softBg('info'), border: '1px solid', borderColor: 'info.main',
                                borderRadius: '10px', px: '8px', py: '2px',
                            }}>With HR</Box>
                        )
                    ) : (
                        canCancel && onCancel && (
                            /* Quiet until pressed: the dialog asks for a reason before
                               anything happens, and a red button on every upcoming
                               row read as an alarm rather than an option. */
                            <ActionBtn variant="ghost" onClick={onCancel} disabled={disabled}>Cancel leave</ActionBtn>
                        )
                    )}
                    {/* One affordance for every row, pending or decided: the whole row
                        opens it, and this says so. */}
                    <Box
                        component="button"
                        type="button"
                        aria-label={isExpanded ? 'Hide details' : 'Show details'}
                        aria-expanded={isExpanded}
                        onClick={(e: React.MouseEvent) => { e.stopPropagation(); onToggleExpand() }}
                        sx={{
                            border: 'none', background: 'none', cursor: 'pointer', p: '4px', ml: '2px',
                            borderRadius: '6px', color: 'text.secondary', display: 'inline-flex', alignSelf: 'center',
                            '&:hover': { bgcolor: 'action.hover', color: 'text.primary' },
                            '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' },
                        }}
                    >
                        <ExpandMoreRoundedIcon sx={{
                            fontSize: 20, transition: 'transform 150ms',
                            transform: isExpanded ? 'rotate(180deg)' : 'none',
                        }} />
                    </Box>
                </Box>
            </Box>

            {isExpanded && (
                <Box sx={{
                    px: '16px', py: '14px', borderTop: '1px solid', borderTopColor: 'divider',
                    bgcolor: 'action.hover',
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', md: '1fr 1fr 1fr' },
                    gap: '14px',
                }}>
                    <ExpandBlock title="Reason">
                        {/* Which child a per-child request is for — the fact the cap
                            is measured against, and the one thing an approving
                            manager could not see anywhere. Only per-child rows carry
                            a childName, so every other row renders as before. */}
                        {!!leave.childName && (
                            <Box sx={{ fontSize: 12, color: 'text.primary', mb: '8px' }}>
                                <Box component="span" sx={{ color: 'text.secondary' }}>Child: </Box>
                                <Box component="strong">{leave.childName}</Box>
                            </Box>
                        )}
                        {reason ? (
                            <Box sx={{ fontSize: 12.5, color: 'text.primary', lineHeight: 1.5, whiteSpace: 'pre-line' }}>{reason}</Box>
                        ) : (
                            <Box component="em" sx={{ fontSize: 12, color: 'text.disabled' }}>No reason provided</Box>
                        )}
                        {leave.evidenceUrl && (
                            <Box sx={{ mt: '8px' }}>
                                <Box
                                    component="a"
                                    href={resolveFileUrl(leave.evidenceUrl)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e: React.MouseEvent) => e.stopPropagation()}
                                    sx={{
                                        display: 'inline-flex', alignItems: 'center', gap: '6px',
                                        p: '4px 10px 4px 6px', bgcolor: 'background.paper',
                                        border: '1px solid', borderColor: 'divider', borderRadius: '14px',
                                        fontSize: 11, color: 'text.primary', textDecoration: 'none',
                                        '&:hover': { bgcolor: softBg('primary'), borderColor: 'primary.main', color: 'primary.main' },
                                    }}
                                >
                                    <Box component="span" sx={{ width: 18, height: 18, borderRadius: '50%', bgcolor: softBg('error'), color: 'error.dark', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10 }}>📄</Box>
                                    View attachment
                                </Box>
                            </Box>
                        )}
                    </ExpandBlock>

                    {hasConflict ? (
                        <ExpandBlock title="⚠️ Overlapping leave">
                            {conflicts!.slice(0, 4).map((c) => (
                                <Box key={c.id} sx={{ display: 'flex', alignItems: 'center', gap: '8px', mb: '6px' }}>
                                    <Box sx={{
                                        width: 26, height: 26, borderRadius: '50%',
                                        bgcolor: avatarBg(c.employeeName), color: '#fff',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                                        fontSize: 10, fontWeight: 600, flexShrink: 0,
                                    }}>{initials(c.employeeName)}</Box>
                                    <Box sx={{ minWidth: 0 }}>
                                        <Box sx={{ fontSize: 12, fontWeight: 500, color: 'text.primary' }}>{c.employeeName}</Box>
                                        <Box sx={{ fontSize: 10, color: 'text.secondary' }}>{fmtShort(c.startDate)} – {fmtShort(c.endDate)}</Box>
                                    </Box>
                                </Box>
                            ))}
                            <Box sx={{ mt: '8px', pt: '8px', borderTop: '1px dashed', borderTopColor: 'divider', fontSize: 11, color: 'warning.dark' }}>
                                Check coverage in {leave.departmentName ?? 'this department'} carefully.
                            </Box>
                            {delegateLine}
                        </ExpandBlock>
                    ) : (
                        <ExpandBlock title="✓ Coverage">
                            <Box sx={{ fontSize: 12, color: 'success.dark', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <Box component="span" sx={{ color: 'success.main' }}>●</Box>
                                No conflicts in {leave.departmentName ?? 'this department'}
                            </Box>
                            <Box sx={{ fontSize: 11, color: 'text.secondary', mt: '6px' }}>
                                No overlapping approved or pending leave on these dates.
                            </Box>
                            {delegateLine}
                        </ExpandBlock>
                    )}

                    <ExpandBlock title="Timeline">
                        {/* Filing writes its own Pending → Pending history row, which
                            read as a second "submitted" line under the synthetic one. */}
                        {!history.some(isFilingRow) && (
                            <TimelineEntry when={fmtDateTime(leave.createdAt)} what={`Submitted by ${leave.employeeName}`} />
                        )}
                        {history.map((h) => (
                            <TimelineEntry
                                key={h.id}
                                when={fmtDateTime(h.changedAt)}
                                what={isFilingRow(h)
                                    ? `Submitted by ${h.changedByUserName}${h.comment && !/^request submitted\.?$/i.test(h.comment.trim()) ? ` — "${h.comment}"` : ''}`
                                    : `${statusChipLabel(h.newStatus)} by ${h.changedByUserName}${h.comment ? ` — "${h.comment}"` : ''}`}
                            />
                        ))}
                    </ExpandBlock>
                </Box>
            )}

            {!isExpanded && leave.status === 'Rejected' && lastHistory?.comment && (
                <Box sx={{
                    mx: '16px', mb: '14px', p: '8px 12px',
                    bgcolor: softBg('error'), borderLeft: '3px solid', borderLeftColor: 'error.main',
                    borderRadius: '6px', fontSize: 12, color: 'error.dark',
                }}>
                    <Box component="strong">{lastHistory.changedByUserName}:</Box> "{lastHistory.comment}"
                </Box>
            )}
        </Box>
    )
}

const OUTCOME_TONE: Partial<Record<AnnualLeave['status'], SemanticPalette>> = {
    Approved: 'success',
    Rejected: 'error',
    Cancelled: 'warning',
}

function OutcomeChip({ status }: { status: AnnualLeave['status'] }) {
    const tone = OUTCOME_TONE[status]
    return (
        <Box component="span" sx={{
            display: 'inline-block', px: '8px', py: '1px', borderRadius: '10px',
            fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap',
            bgcolor: tone ? softBg(tone) : 'action.hover', color: tone ? `${tone}.dark` : 'text.secondary',
        }}>
            {statusChipLabel(status)}
        </Box>
    )
}

function ExpandBlock({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '8px', p: '12px 14px' }}>
            <Box sx={{ fontSize: 11, fontWeight: 600, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.05em', mb: '8px' }}>
                {title}
            </Box>
            {children}
        </Box>
    )
}

/** The history row a request writes when it is filed: no status change, into Pending. */
function isFilingRow(h: LeaveStatusHistory) {
    return h.newStatus === 'Pending' && (h.oldStatus == null || h.oldStatus === 'Pending')
}

function TimelineEntry({ when, what }: { when: string; what: string }) {
    return (
        <Box sx={{ display: 'flex', gap: '10px', fontSize: 11, mb: '6px', '&:last-child': { mb: 0 } }}>
            <Box sx={{ color: 'text.secondary', minWidth: 110, flexShrink: 0 }}>{when}</Box>
            <Box sx={{ color: 'text.primary' }}>{what}</Box>
        </Box>
    )
}

const typeColors: Record<TypeKey, { bg: SxColor; fg: string }> = {
    annual:      { bg: softBg('info'),    fg: 'info.dark' },
    sick:        { bg: softBg('error'),   fg: 'error.dark' },
    personal:    { bg: softBg('primary'), fg: 'primary.dark' },
    bereavement: { bg: 'action.hover',    fg: 'text.primary' },
    unpaid:      { bg: 'divider',         fg: 'text.secondary' },
    maternity:   { bg: softBg('secondary'), fg: 'secondary.dark' },
    other:       { bg: 'divider',         fg: 'text.secondary' },
}
