import { useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { observer } from 'mobx-react-lite'
import CircleRoundedIcon from '@mui/icons-material/CircleRounded'
import DarkModeRoundedIcon from '@mui/icons-material/DarkModeRounded'
import LightModeRoundedIcon from '@mui/icons-material/LightModeRounded'
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded'
import PersonRoundedIcon from '@mui/icons-material/PersonRounded'
import NotificationsNoneRoundedIcon from '@mui/icons-material/NotificationsNoneRounded'
import SettingsBrightnessRoundedIcon from '@mui/icons-material/SettingsBrightnessRounded'
import Badge from '@mui/material/Badge'
import Box from '@mui/material/Box'
import Divider from '@mui/material/Divider'
import IconButton from '@mui/material/IconButton'
import ListItemIcon from '@mui/material/ListItemIcon'
import ListItemText from '@mui/material/ListItemText'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import { getOpenAnnualLeaves, getRecentLeaveStatusHistories, getSystemErrors, getOpenTimesheets, getRecentTimesheetStatusHistories, getWorkTasks } from '../../lib/api'
import { canDecide, isTimesheetWithManager, statusPhrase } from '../../lib/approval-stage'
import { useStore } from '../../lib/mobx'
import { managerViewForPath } from '../../lib/manager-view'
import { isAdministrator, isHrAdministrator, isSystemAdministrator } from '../../lib/roles'
import { formatServerDateTime as formatChangedAt, parseServerDate } from '../../lib/server-date'
import { shortExceptionType, systemErrorRowId } from '../../lib/system-errors'
import type { ThemePreference } from '../../lib/mobx/uiStore'
import type { LeaveStatusHistory } from '../../lib/types/leave-status-history'
import type { WorkTask } from '../../lib/types/work-task'
import AttendanceWidget from './AttendanceWidget'

const recentWindowDays = 7
const managerReadPrefix = 'manager-read-leave-notifications:'
const managerTsReadPrefix = 'manager-read-timesheet-notifications:'
// A request HR returned that the employee resubmitted inside HR's dates: it goes
// straight back to HR, so it is nobody's to decide in the Manager's queue, but the
// manager approved the wider dates and is told how it ended up. Keyed by history id.
const managerResubmitReadPrefix = 'manager-read-resubmitted-leave-notifications:'
const managerTaskReadPrefix = 'manager-read-task-confirm-notifications:'
// A task somebody else put the caller on, or sent back to them. Read by the Employee's
// and the Manager's bell alike — an HR Administrator is never handed one.
const assignedTaskReadPrefix = 'assignee-read-task-notifications:'
const employeeReadPrefix = 'employee-read-status-notifications:'
const employeeTsReadPrefix = 'employee-read-timesheet-status-notifications:'
// A System Administrator's bell lists system errors, not leave. Keyed by row id plus
// last occurrence, so a fault that comes back after being read is unread again.
const systemReadPrefix = 'system-read-error-notifications:'
const systemErrorReadKey = (id: number, lastOccurredAtUtc: string) => `${id}@${lastOccurredAtUtc}`
// A fallback, not the primary signal: SignalR's notificationsUpdated refreshes
// the bell the moment something changes (and keepConnected keeps it connected
// through an API restart). The lists behind the bell are unpaged, so polling
// them every 15 seconds — in hidden tabs too — cost far more than it bought.
// Hidden tabs no longer poll at all; React Query refetches on focus.
const notificationRefreshMs = 60_000

function getStoredIds(key: string): string[] {
    const raw = window.localStorage.getItem(key)
    if (!raw) return []
    try {
        const parsed = JSON.parse(raw)
        return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
    } catch {
        return []
    }
}

function scrollToId(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

const Topbar = observer(function Topbar() {
    const { authStore, uiStore } = useStore()
    const location = useLocation()
    const isAdminUser = isAdministrator(authStore.user?.roles)
    const isManagerUser = authStore.user?.roles?.includes('Manager') ?? false
    // Three bells. A Manager's and an HR Administrator's list what they can decide —
    // for HR that is the requests awaiting HR approval (canDecide with no type reads
    // a Pending row as the manager's), not the employee's status feed it used to get;
    // an Employee's lists what happened to their own leave and timesheets; a System
    // Administrator's lists the errors the system hit — the role neither files nor
    // decides leave, so the status feed was everyone else's news, and the one thing
    // the role is emailed about (SystemErrorNotifier) never reached it. The manager's
    // and HR's bell also lists the tasks marked done that wait for their confirmation.
    const isSystemAdminUser = isSystemAdministrator(authStore.user?.roles)
    const isHrAdminUser = isHrAdministrator(authStore.user?.roles)
    const shouldUseManagerNotifications = (isManagerUser && !isAdminUser) || isHrAdminUser
    const shouldUseSystemNotifications = isSystemAdminUser
    const shouldUseEmployeeNotifications = !shouldUseManagerNotifications && !shouldUseSystemNotifications

    const managerKey = `${managerReadPrefix}${authStore.user?.id ?? ''}`
    const managerTsKey = `${managerTsReadPrefix}${authStore.user?.id ?? ''}`
    const managerResubmitKey = `${managerResubmitReadPrefix}${authStore.user?.id ?? ''}`
    const managerTaskKey = `${managerTaskReadPrefix}${authStore.user?.id ?? ''}`
    const assignedTaskKey = `${assignedTaskReadPrefix}${authStore.user?.id ?? ''}`
    const employeeKey = `${employeeReadPrefix}${authStore.user?.id ?? ''}`
    const employeeTsKey = `${employeeTsReadPrefix}${authStore.user?.id ?? ''}`
    const systemKey = `${systemReadPrefix}${authStore.user?.id ?? ''}`

    const [anchorEl, setAnchorEl] = useState<null | HTMLElement>(null)
    const [readManagerIds, setReadManagerIds] = useState<string[]>(() => getStoredIds(managerKey))
    const [readManagerTsIds, setReadManagerTsIds] = useState<string[]>(() => getStoredIds(managerTsKey))
    const [readManagerResubmitIds, setReadManagerResubmitIds] = useState<string[]>(() => getStoredIds(managerResubmitKey))
    const [readManagerTaskKeys, setReadManagerTaskKeys] = useState<string[]>(() => getStoredIds(managerTaskKey))
    const [readAssignedTaskKeys, setReadAssignedTaskKeys] = useState<string[]>(() => getStoredIds(assignedTaskKey))
    const [readEmployeeIds, setReadEmployeeIds] = useState<string[]>(() => getStoredIds(employeeKey))
    const [readEmployeeTsIds, setReadEmployeeTsIds] = useState<string[]>(() => getStoredIds(employeeTsKey))
    const [readSystemKeys, setReadSystemKeys] = useState<string[]>(() => getStoredIds(systemKey))

    const { data: statusHistories, isLoading: isLoadingStatus } = useQuery({
        // The newest changes only, under their own key inside the prefix every
        // invalidation uses.
        queryKey: ['leaveStatusHistories', 'recent'],
        queryFn: getRecentLeaveStatusHistories,
        // The employee's feed, and the manager's resubmitted-to-HR notices; the
        // server already scopes a manager's history to their departments.
        enabled: authStore.isAuthenticated && (shouldUseEmployeeNotifications || isManagerUser),
        refetchInterval: authStore.isAuthenticated && (shouldUseEmployeeNotifications || isManagerUser) ? notificationRefreshMs : false,
    })

    const { data: tsStatusHistories, isLoading: isLoadingTsStatus } = useQuery({
        queryKey: ['timesheetStatusHistories', 'recent'],
        queryFn: getRecentTimesheetStatusHistories,
        enabled: authStore.isAuthenticated && shouldUseEmployeeNotifications,
        refetchInterval: authStore.isAuthenticated && shouldUseEmployeeNotifications ? notificationRefreshMs : false,
    })

    const { data: annualLeaves, isLoading: isLoadingLeaves } = useQuery({
        // Open rows only, under their own key — still under the 'annualLeaves'
        // prefix every mutation and the SignalR refresh invalidate.
        queryKey: ['annualLeaves', 'open'],
        queryFn: getOpenAnnualLeaves,
        enabled: authStore.isAuthenticated && shouldUseManagerNotifications,
        refetchInterval: authStore.isAuthenticated && shouldUseManagerNotifications ? notificationRefreshMs : false,
    })

    const { data: timesheets, isLoading: isLoadingTimesheets } = useQuery({
        queryKey: ['timesheets', 'open'],
        queryFn: getOpenTimesheets,
        enabled: authStore.isAuthenticated && shouldUseManagerNotifications,
        refetchInterval: authStore.isAuthenticated && shouldUseManagerNotifications ? notificationRefreshMs : false,
    })

    // The Tasks page's key, so its mutations and the SignalR notificationsUpdated
    // invalidation (sent on every task write) refresh the bell. Not polled like the
    // rest: the list is every task in scope with its logged hours, heavy to fetch
    // on a timer for the few rows the bell shows. Not fetched for an Employee:
    // they have no Tasks page for a task notification to open.
    const shouldFetchTasks = shouldUseManagerNotifications
    const { data: workTasks, isLoading: isLoadingTasks } = useQuery({
        queryKey: ['work-tasks'],
        queryFn: getWorkTasks,
        enabled: authStore.isAuthenticated && shouldFetchTasks,
    })

    const { data: systemErrors, isLoading: isLoadingSystemErrors } = useQuery({
        queryKey: ['systemErrors'],
        queryFn: () => getSystemErrors(),
        enabled: authStore.isAuthenticated && shouldUseSystemNotifications,
        refetchInterval: authStore.isAuthenticated && shouldUseSystemNotifications ? notificationRefreshMs : false,
    })

    const tsTime = (s: string) => parseServerDate(s)?.getTime() ?? 0

    // Two kinds of news about a request that left the manager's hands, neither of
    // which puts it in their own queue: somebody else (HR, or a fellow manager)
    // returned it to the employee, or the employee put a returned request back
    // inside HR's dates, so it is with HR again.
    const isReturnedByOther = (h: LeaveStatusHistory) =>
        h.newStatus === 'Returned' && h.changedByUserId !== authStore.user?.id
    const isResubmittedToHr = (h: LeaveStatusHistory) =>
        h.oldStatus === 'Returned' && h.newStatus === 'AwaitingHrApproval' && h.changedByUserId === h.employeeId
    const managerResubmittedItems = !isManagerUser ? [] : (statusHistories ?? [])
        .filter((h) => (isReturnedByOther(h) || isResubmittedToHr(h)) && h.employeeId !== authStore.user?.id
            && tsTime(h.changedAt) >= Date.now() - recentWindowDays * 24 * 60 * 60 * 1000)
        .sort((a, b) => tsTime(b.changedAt) - tsTime(a.changedAt))

    // A returned request not resubmitted before its start date is cancelled by the
    // server in the employee's own name (it has nobody else's), so it must not be
    // filtered out as the employee's own doing. Nothing else writes Returned →
    // Cancelled: the employee's own withdrawal deletes the request.
    const isExpiredReturn = (h: LeaveStatusHistory) => h.oldStatus === 'Returned' && h.newStatus === 'Cancelled'

    const employeeLeaveItems = (statusHistories ?? [])
        .filter((item) => item.changedByUserId !== authStore.user?.id || isExpiredReturn(item))
        .map((item) => ({ kind: 'leave' as const, item, ts: tsTime(item.changedAt) }))

    const employeeTsItems = (tsStatusHistories ?? [])
        .filter((item) => item.changedByUserId !== authStore.user?.id)
        .map((item) => ({ kind: 'timesheet' as const, item, ts: tsTime(item.changedAt) }))

    const employeeMerged = [...employeeLeaveItems, ...employeeTsItems]
        .sort((a, b) => b.ts - a.ts)
        .slice(0, 50)

    const employeeNotifications = employeeLeaveItems.map(e => e.item)
    const employeeTsNotifications = employeeTsItems.map(e => e.item)

    const managerPendingRequests = (annualLeaves ?? [])
        .filter((l) => canDecide(l, { isHrAdministrator: isHrAdminUser }, undefined) && l.employeeId !== authStore.user?.id)
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())

    const managerPendingTimesheets = (timesheets ?? [])
        .filter((t) => (t.status === 'Submitted' || t.status === 'Resubmitted')
            && !isTimesheetWithManager(t, { isHrAdministrator: isHrAdminUser }))
        .sort((a, b) => {
            const aDate = a.submittedAt ?? a.createdAt
            const bDate = b.submittedAt ?? b.createdAt
            return new Date(bDate).getTime() - new Date(aDate).getTime()
        })

    // Keyed by id and last update, so a task sent back and marked done again is news again.
    const taskConfirmReadKey = (t: { id: number; updatedAtUtc: string }) => `${t.id}:${t.updatedAtUtc}`
    const managerTasksToConfirm = (workTasks ?? [])
        .filter((t) => t.canConfirm === true)
        .sort((a, b) => tsTime(b.updatedAtUtc) - tsTime(a.updatedAtUtc))

    // Tasks somebody else put the caller on: a new one while it is still To Do, and one
    // sent back to them (keyed by the send-back time, so a second send-back is news again).
    // No assignment time is stored, so a newcomer added by an edit reads the task's creation.
    const myId = authStore.user?.id
    type MyTaskItem = { kind: 'assigned' | 'sent-back'; key: string; task: WorkTask; ts: number }
    const myTaskItems = (workTasks ?? [])
        .filter((t) => t.createdById !== myId && t.assignees.some((a) => a.userId === myId))
        .flatMap((t): MyTaskItem[] => {
            if (t.status === 'ToDo') return [{ kind: 'assigned', key: `assigned:${t.id}`, task: t, ts: tsTime(t.createdAtUtc) }]
            if (t.status === 'InProgress' && t.sentBackAtUtc) return [{ kind: 'sent-back', key: `sent-back:${t.id}@${t.sentBackAtUtc}`, task: t, ts: tsTime(t.sentBackAtUtc) }]
            return []
        })
        .sort((a, b) => b.ts - a.ts)

    const readManagerSet = useMemo(() => new Set(readManagerIds), [readManagerIds])
    const readManagerTaskSet = useMemo(() => new Set(readManagerTaskKeys), [readManagerTaskKeys])
    const readAssignedTaskSet = useMemo(() => new Set(readAssignedTaskKeys), [readAssignedTaskKeys])
    const readManagerTsSet = useMemo(() => new Set(readManagerTsIds), [readManagerTsIds])
    const readManagerResubmitSet = useMemo(() => new Set(readManagerResubmitIds), [readManagerResubmitIds])
    const readEmployeeSet = useMemo(() => new Set(readEmployeeIds), [readEmployeeIds])
    const readEmployeeTsSet = useMemo(() => new Set(readEmployeeTsIds), [readEmployeeTsIds])
    const readSystemSet = useMemo(() => new Set(readSystemKeys), [readSystemKeys])

    const unreadManagerRequests = managerPendingRequests.filter((item) => !readManagerSet.has(item.id))
    const unreadManagerTimesheets = managerPendingTimesheets.filter((item) => !readManagerTsSet.has(item.id))
    const unreadManagerResubmitted = managerResubmittedItems.filter((item) => !readManagerResubmitSet.has(item.id))
    const unreadManagerTasks = managerTasksToConfirm.filter((t) => !readManagerTaskSet.has(taskConfirmReadKey(t)))
    const unreadMyTasks = myTaskItems.filter((item) => !readAssignedTaskSet.has(item.key))
    const unreadEmployeeNotifs = employeeNotifications.filter((item) => !readEmployeeSet.has(item.id))
    const unreadEmployeeTsNotifs = employeeTsNotifications.filter((item) => !readEmployeeTsSet.has(item.id))
    const recentThreshold = Date.now() - recentWindowDays * 24 * 60 * 60 * 1000
    const systemNotifications = (systemErrors ?? []).slice(0, 50)
    const isSystemErrorUnread = (id: number, lastOccurredAtUtc: string) => !readSystemSet.has(systemErrorReadKey(id, lastOccurredAtUtc))
    const unreadSystemErrors = systemNotifications.filter((e) => isSystemErrorUnread(e.id, e.lastOccurredAtUtc))
    const unreadCount = shouldUseManagerNotifications
        ? unreadManagerRequests.length + unreadManagerTimesheets.length + unreadManagerResubmitted.length + unreadManagerTasks.length + unreadMyTasks.length
        : shouldUseSystemNotifications
            ? unreadSystemErrors.filter((e) => tsTime(e.lastOccurredAtUtc) >= recentThreshold).length
            : unreadEmployeeNotifs.filter((item) => new Date(item.changedAt).getTime() >= recentThreshold).length
              + unreadEmployeeTsNotifs.filter((item) => new Date(item.changedAt).getTime() >= recentThreshold).length
              + unreadMyTasks.length

    const managerNotifications = unreadManagerRequests.slice(0, 50)
    const managerTsNotifications = unreadManagerTimesheets.slice(0, 50)
    const managerResubmitNotifications = unreadManagerResubmitted.slice(0, 50)
    const managerTaskNotifications = unreadManagerTasks.slice(0, 50)
    const myTaskNotifications = shouldFetchTasks ? unreadMyTasks.slice(0, 50) : []
    const isLoading = shouldUseManagerNotifications
        ? (isLoadingLeaves || isLoadingTimesheets || isLoadingTasks || (isManagerUser && isLoadingStatus))
        : shouldUseSystemNotifications
            ? isLoadingSystemErrors
            : (isLoadingStatus || isLoadingTsStatus || isLoadingTasks)

    useEffect(() => { setReadManagerIds(getStoredIds(managerKey)) }, [managerKey])
    useEffect(() => { setReadManagerTsIds(getStoredIds(managerTsKey)) }, [managerTsKey])
    useEffect(() => { setReadManagerResubmitIds(getStoredIds(managerResubmitKey)) }, [managerResubmitKey])
    useEffect(() => { setReadManagerTaskKeys(getStoredIds(managerTaskKey)) }, [managerTaskKey])
    useEffect(() => { setReadAssignedTaskKeys(getStoredIds(assignedTaskKey)) }, [assignedTaskKey])
    useEffect(() => { setReadEmployeeIds(getStoredIds(employeeKey)) }, [employeeKey])
    useEffect(() => { setReadEmployeeTsIds(getStoredIds(employeeTsKey)) }, [employeeTsKey])
    useEffect(() => { setReadSystemKeys(getStoredIds(systemKey)) }, [systemKey])

    useEffect(() => {
        if (!shouldUseManagerNotifications || isLoadingLeaves || !annualLeaves) return
        const pendingIds = new Set(managerPendingRequests.map((l) => l.id))
        const pruned = readManagerIds.filter((id) => pendingIds.has(id))
        if (pruned.length !== readManagerIds.length) {
            setReadManagerIds(pruned)
            window.localStorage.setItem(managerKey, JSON.stringify(pruned))
        }
    }, [annualLeaves, isLoadingLeaves, managerPendingRequests, managerKey, readManagerIds, shouldUseManagerNotifications])

    useEffect(() => {
        if (!shouldUseManagerNotifications || isLoadingTimesheets || !timesheets) return
        const pendingIds = new Set(managerPendingTimesheets.map((t) => t.id))
        const pruned = readManagerTsIds.filter((id) => pendingIds.has(id))
        if (pruned.length !== readManagerTsIds.length) {
            setReadManagerTsIds(pruned)
            window.localStorage.setItem(managerTsKey, JSON.stringify(pruned))
        }
    }, [timesheets, isLoadingTimesheets, managerPendingTimesheets, managerTsKey, readManagerTsIds, shouldUseManagerNotifications])

    useEffect(() => {
        if (!shouldUseManagerNotifications || isLoadingTasks || !workTasks) return
        const liveKeys = new Set(managerTasksToConfirm.map(taskConfirmReadKey))
        const pruned = readManagerTaskKeys.filter((key) => liveKeys.has(key))
        if (pruned.length !== readManagerTaskKeys.length) {
            setReadManagerTaskKeys(pruned)
            window.localStorage.setItem(managerTaskKey, JSON.stringify(pruned))
        }
    }, [workTasks, isLoadingTasks, managerTasksToConfirm, managerTaskKey, readManagerTaskKeys, shouldUseManagerNotifications])

    useEffect(() => {
        if (!shouldFetchTasks || isLoadingTasks || !workTasks) return
        const liveKeys = new Set(myTaskItems.map((item) => item.key))
        const pruned = readAssignedTaskKeys.filter((key) => liveKeys.has(key))
        if (pruned.length !== readAssignedTaskKeys.length) {
            setReadAssignedTaskKeys(pruned)
            window.localStorage.setItem(assignedTaskKey, JSON.stringify(pruned))
        }
    }, [workTasks, isLoadingTasks, myTaskItems, assignedTaskKey, readAssignedTaskKeys, shouldFetchTasks])

    useEffect(() => {
        if (!isManagerUser || !statusHistories) return
        const liveIds = new Set(statusHistories.map((item) => item.id))
        const pruned = readManagerResubmitIds.filter((id) => liveIds.has(id))
        if (pruned.length !== readManagerResubmitIds.length) {
            setReadManagerResubmitIds(pruned)
            window.localStorage.setItem(managerResubmitKey, JSON.stringify(pruned))
        }
    }, [isManagerUser, statusHistories, managerResubmitKey, readManagerResubmitIds])

    useEffect(() => {
        if (!statusHistories) return
        const historyIds = new Set(statusHistories.map((item) => item.id))
        const pruned = readEmployeeIds.filter((id) => historyIds.has(id))
        if (pruned.length !== readEmployeeIds.length) {
            setReadEmployeeIds(pruned)
            window.localStorage.setItem(employeeKey, JSON.stringify(pruned))
        }
    }, [statusHistories, employeeKey, readEmployeeIds])

    useEffect(() => {
        if (!tsStatusHistories) return
        const historyIds = new Set(tsStatusHistories.map((item) => item.id))
        const pruned = readEmployeeTsIds.filter((id) => historyIds.has(id))
        if (pruned.length !== readEmployeeTsIds.length) {
            setReadEmployeeTsIds(pruned)
            window.localStorage.setItem(employeeTsKey, JSON.stringify(pruned))
        }
    }, [tsStatusHistories, employeeTsKey, readEmployeeTsIds])

    useEffect(() => {
        if (!systemErrors) return
        const liveKeys = new Set(systemErrors.map((e) => systemErrorReadKey(e.id, e.lastOccurredAtUtc)))
        const pruned = readSystemKeys.filter((key) => liveKeys.has(key))
        if (pruned.length !== readSystemKeys.length) {
            setReadSystemKeys(pruned)
            window.localStorage.setItem(systemKey, JSON.stringify(pruned))
        }
    }, [systemErrors, systemKey, readSystemKeys])

    const handleManagerClick = (leaveId: string) => {
        const updated = Array.from(new Set([...readManagerIds, leaveId]))
        setReadManagerIds(updated)
        window.localStorage.setItem(managerKey, JSON.stringify(updated))
        setAnchorEl(null)
        uiStore.navigateToTeamLeave()
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#team-leave-approvals`)
        window.dispatchEvent(new HashChangeEvent('hashchange'))
    }

    const handleManagerResubmitClick = (historyId: string) => {
        const updated = Array.from(new Set([...readManagerResubmitIds, historyId]))
        setReadManagerResubmitIds(updated)
        window.localStorage.setItem(managerResubmitKey, JSON.stringify(updated))
        setAnchorEl(null)
        uiStore.navigateToTeamLeave()
    }

    const handleManagerTimesheetClick = (timesheetId: string) => {
        const updated = Array.from(new Set([...readManagerTsIds, timesheetId]))
        setReadManagerTsIds(updated)
        window.localStorage.setItem(managerTsKey, JSON.stringify(updated))
        setAnchorEl(null)
        uiStore.navigateToTeamTimesheets()
    }

    const handleManagerTaskClick = (key: string) => {
        const updated = Array.from(new Set([...readManagerTaskKeys, key]))
        setReadManagerTaskKeys(updated)
        window.localStorage.setItem(managerTaskKey, JSON.stringify(updated))
        setAnchorEl(null)
        uiStore.navigateToTasks()
    }

    const handleMyTaskClick = (key: string) => {
        const updated = Array.from(new Set([...readAssignedTaskKeys, key]))
        setReadAssignedTaskKeys(updated)
        window.localStorage.setItem(assignedTaskKey, JSON.stringify(updated))
        setAnchorEl(null)
        uiStore.navigateToTasks()
    }

    const handleEmployeeClick = (notifId: string, leaveId: string) => {
        const updated = Array.from(new Set([...readEmployeeIds, notifId]))
        setReadEmployeeIds(updated)
        window.localStorage.setItem(employeeKey, JSON.stringify(updated))
        setAnchorEl(null)
        uiStore.navigateToMyLeave('requests')
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#my-requests`)
        window.dispatchEvent(new HashChangeEvent('hashchange'))
        window.setTimeout(() => scrollToId(`leave-card-${leaveId}`), 100)
    }

    const handleEmployeeTsClick = (notifId: string) => {
        const updated = Array.from(new Set([...readEmployeeTsIds, notifId]))
        setReadEmployeeTsIds(updated)
        window.localStorage.setItem(employeeTsKey, JSON.stringify(updated))
        setAnchorEl(null)
        uiStore.navigateToTimesheets()
    }

    const handleSystemErrorClick = (id: number, lastOccurredAtUtc: string) => {
        const updated = Array.from(new Set([...readSystemKeys, systemErrorReadKey(id, lastOccurredAtUtc)]))
        setReadSystemKeys(updated)
        window.localStorage.setItem(systemKey, JSON.stringify(updated))
        setAnchorEl(null)
        uiStore.navigateToAdminSection('system-log')
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${systemErrorRowId(id)}`)
        window.dispatchEvent(new HashChangeEvent('hashchange'))
        window.setTimeout(() => scrollToId(systemErrorRowId(id)), 100)
    }

    let pageTitle = 'Dashboard'
    const path = location.pathname
    if (path.startsWith('/my-leave')) pageTitle = 'My Leave'
    else if (path.startsWith('/apply-leave')) pageTitle = 'Apply for Leave'
    else if (path.startsWith('/leave-management')) pageTitle = isAdminUser ? 'Leave Management' : 'Team Leave'
    else if (path.startsWith('/assistant')) pageTitle = 'Assistant'
    else if (path.startsWith('/approved-projects')) pageTitle = 'Approved Projects'
    else if (path.startsWith('/timesheets-management')) pageTitle = 'Approve Timesheets'
    // One sidebar entry, "Timesheets", covers the list and the editor; the title agrees.
    else if (path.startsWith('/timesheets')) pageTitle = isAdminUser ? 'All Timesheets' : 'Timesheets'
    else if (path.startsWith('/new-timesheet')) pageTitle = 'Timesheets'
    else if (path.startsWith('/team-attendance')) pageTitle = 'Team Attendance'
    else if (path.startsWith('/attendance-management')) pageTitle = 'Attendance'
    else if (path.startsWith('/attendance')) pageTitle = 'My Attendance'
    else if (path.startsWith('/admin/')) {
        const s = path.split('/')[2]
        if (s === 'users') pageTitle = 'Users'
        else if (s === 'departments') pageTitle = 'Departments'
        else if (s === 'leave-types' || s === 'leave') pageTitle = 'Leave Types'
        else if (s === 'projects') pageTitle = 'Projects'
        else if (s === 'project-activities') pageTitle = 'Activities'
        else if (s === 'components') pageTitle = 'Components'
        else if (s === 'project-types') pageTitle = 'Project Types'
        else if (s === 'organization') pageTitle = 'Organization'
        else if (s === 'reminders-notifications') pageTitle = 'Notification Settings'
        else if (s === 'system-log') pageTitle = 'System Log'
        else if (s === 'task-settings') pageTitle = 'Task Settings'
        else pageTitle = 'Administration'
    }

    // Only a Manager who is not also an administrator gets the two-half dashboard.
    const showDashboardSwitch = isManagerUser && !isAdminUser
    const shownView = managerViewForPath(path, uiStore.dashboardView)
    const pickView = (v: 'mine' | 'team') => {
        uiStore.setDashboardView(v)
        // Off the dashboard the page would keep its own half showing, so go where the choice leads.
        if (!path.startsWith('/dashboard')) uiStore.navigateToDashboard()
    }
    const teamWaiting = managerPendingRequests.length + managerPendingTimesheets.length

    return (
        <Box
            component="header"
            sx={{
                position: 'sticky',
                top: 0,
                zIndex: 1100,
                bgcolor: 'background.paper',
                borderBottom: 1,
                borderColor: 'divider',
                height: 56,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                px: 3,
                flexShrink: 0,
            }}
        >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2.5, minWidth: 0 }}>
                <Typography sx={{ fontSize: 16, fontWeight: 600, color: 'text.primary' }}>
                    {pageTitle}
                </Typography>
                {/* A Manager's world has two halves (their own work, their team's); the switch sits beside the title on every page. */}
                {showDashboardSwitch && (
                    <ToggleButtonGroup
                        exclusive
                        size="small"
                        value={shownView}
                        onChange={(_, v) => { if (v) pickView(v) }}
                        aria-label="Dashboard view"
                        sx={{
                            bgcolor: 'action.hover', p: '3px', borderRadius: 999, gap: '2px',
                            '& .MuiToggleButtonGroup-grouped': {
                                border: 0, borderRadius: '999px !important', px: 1.75, py: 0.5, gap: 0.75,
                                textTransform: 'none', fontSize: 13, fontWeight: 600, color: 'text.secondary',
                                '&.Mui-selected': { bgcolor: 'background.paper', color: 'primary.main', boxShadow: 1, '&:hover': { bgcolor: 'background.paper' } },
                            },
                        }}
                    >
                        <ToggleButton value="mine" aria-label="My work">
                            <PersonRoundedIcon sx={{ fontSize: 18 }} /> My work
                        </ToggleButton>
                        <ToggleButton value="team" aria-label="My team">
                            <GroupsRoundedIcon sx={{ fontSize: 18 }} /> My team
                            {teamWaiting > 0 && (
                                <Box component="span" sx={{ ml: 0.25, minWidth: 18, height: 18, px: '5px', borderRadius: 9, display: 'inline-grid', placeItems: 'center', fontSize: 11, fontWeight: 800, color: '#fff', bgcolor: 'warning.main' }}>
                                    {teamWaiting}
                                </Box>
                            )}
                        </ToggleButton>
                    </ToggleButtonGroup>
                )}
            </Box>

            {/* Personal controls — grouped as one cluster and set off from the page
                title (which reflects navigation) with a divider and a pill container. */}
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                <Divider orientation="vertical" flexItem sx={{ my: 1 }} />
                <Box
                    sx={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 1,
                        px: 1,
                        py: 0.5,
                        borderRadius: 999,
                        bgcolor: 'action.hover',
                    }}
                >
                    <AttendanceWidget enabled={!!authStore.user && !isAdminUser} />
                    <ToggleButtonGroup
                        size="small"
                        exclusive
                        value={uiStore.themePreference}
                        onChange={(_, next: ThemePreference | null) => { if (next) uiStore.setThemePreference(next) }}
                        aria-label="Color mode"
                        sx={{ '& .MuiToggleButton-root': { px: 1, py: 0.5, border: 0 } }}
                    >
                        <Tooltip title="Light">
                            <ToggleButton value="light" aria-label="Light mode">
                                <LightModeRoundedIcon fontSize="small" />
                            </ToggleButton>
                        </Tooltip>
                        <Tooltip title="Dark">
                            <ToggleButton value="dark" aria-label="Dark mode">
                                <DarkModeRoundedIcon fontSize="small" />
                            </ToggleButton>
                        </Tooltip>
                        <Tooltip title="System · dark chrome, light body">
                            <ToggleButton value="system" aria-label="System mode">
                                <SettingsBrightnessRoundedIcon fontSize="small" />
                            </ToggleButton>
                        </Tooltip>
                    </ToggleButtonGroup>
                    <Tooltip title="Notifications">
                        <IconButton size="small" onClick={(e) => setAnchorEl(e.currentTarget)}>
                            <Badge badgeContent={unreadCount} color="error">
                                <NotificationsNoneRoundedIcon />
                            </Badge>
                        </IconButton>
                    </Tooltip>
                </Box>
            </Box>

            <Menu
                anchorEl={anchorEl}
                open={Boolean(anchorEl)}
                onClose={() => setAnchorEl(null)}
                transformOrigin={{ horizontal: 'right', vertical: 'top' }}
                anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
                slotProps={{ paper: { sx: { minWidth: 280, maxWidth: 360, maxHeight: 'min(420px, calc(100vh - 96px))', overflowY: 'auto' } } }}
            >
                <MenuItem disabled>
                    <Typography variant="subtitle2" fontWeight={700}>Notifications</Typography>
                </MenuItem>
                <Divider />
                {isLoading && (
                    <MenuItem disabled><ListItemText primary="Loading notifications..." /></MenuItem>
                )}
                {!isLoading && shouldUseManagerNotifications && managerNotifications.length === 0 && managerTsNotifications.length === 0 && managerResubmitNotifications.length === 0 && managerTaskNotifications.length === 0 && myTaskNotifications.length === 0 && (
                    <MenuItem disabled><ListItemText primary="No notifications yet" /></MenuItem>
                )}
                {!isLoading && shouldUseEmployeeNotifications && employeeMerged.length === 0 && myTaskNotifications.length === 0 && (
                    <MenuItem disabled><ListItemText primary="No notifications yet" /></MenuItem>
                )}
                {!isLoading && myTaskNotifications.map(({ kind, key, task }) => (
                    <MenuItem key={key} onClick={() => handleMyTaskClick(key)}>
                        <ListItemIcon>
                            <CircleRoundedIcon sx={{ fontSize: 10, color: kind === 'sent-back' ? 'warning.main' : 'error.main' }} />
                        </ListItemIcon>
                        <ListItemText
                            primary={kind === 'sent-back' ? `${task.title} was sent back to you` : `New task: ${task.title}`}
                            secondary={kind === 'sent-back'
                                ? `Sent back ${formatChangedAt(task.sentBackAtUtc ?? task.updatedAtUtc)}`
                                : `From ${task.createdByName} · ${formatChangedAt(task.createdAtUtc)}`}
                            slotProps={{ primary: { sx: { whiteSpace: 'normal', wordBreak: 'break-word' } } }}
                        />
                    </MenuItem>
                ))}
                {!isLoading && shouldUseSystemNotifications && systemNotifications.length === 0 && (
                    <MenuItem disabled><ListItemText primary="No system errors" secondary="Errors the system hits are listed here and emailed to you" /></MenuItem>
                )}
                {!isLoading && shouldUseSystemNotifications && systemNotifications.map((error) => {
                    const isUnread = isSystemErrorUnread(error.id, error.lastOccurredAtUtc)
                    const isRecent = tsTime(error.lastOccurredAtUtc) >= recentThreshold
                    return (
                        <MenuItem key={`err-${error.id}`} onClick={() => handleSystemErrorClick(error.id, error.lastOccurredAtUtc)}>
                            <ListItemIcon>
                                <CircleRoundedIcon sx={{ fontSize: 10, color: isUnread && isRecent ? 'error.main' : 'divider' }} />
                            </ListItemIcon>
                            <ListItemText
                                primary={`System error in ${error.source}${error.occurrences > 1 ? ` (×${error.occurrences})` : ''}`}
                                secondary={`${shortExceptionType(error.exceptionType)} · ${formatChangedAt(error.lastOccurredAtUtc)}`}
                                slotProps={{ primary: { sx: { whiteSpace: 'normal', wordBreak: 'break-word' } } }}
                            />
                        </MenuItem>
                    )
                })}
                {!isLoading && shouldUseManagerNotifications && managerNotifications.map((item) => (
                    <MenuItem key={item.id} onClick={() => handleManagerClick(item.id)}>
                        <ListItemIcon>
                            <CircleRoundedIcon sx={{ fontSize: 10, color: 'error.main' }} />
                        </ListItemIcon>
                        <ListItemText
                            primary={isHrAdminUser
                                ? `Leave request from ${item.employeeName} awaiting HR approval`
                                : `New leave request from ${item.employeeName}`}
                            secondary={`Submitted ${formatChangedAt(item.createdAt)}`}
                        />
                    </MenuItem>
                ))}
                {!isLoading && shouldUseManagerNotifications && managerResubmitNotifications.map((item) => (
                    <MenuItem key={`resubmit-${item.id}`} onClick={() => handleManagerResubmitClick(item.id)}>
                        <ListItemIcon>
                            <CircleRoundedIcon sx={{ fontSize: 10, color: 'warning.main' }} />
                        </ListItemIcon>
                        <ListItemText
                            primary={item.newStatus === 'Returned'
                                ? `${item.changedByUserName} returned ${item.employeeName}'s leave request`
                                : `${item.employeeName} resubmitted a returned leave request`}
                            secondary={item.newStatus === 'Returned'
                                ? `Back with the employee to resubmit · ${formatChangedAt(item.changedAt)}`
                                : `Back with HR, inside the dates you approved · ${formatChangedAt(item.changedAt)}`}
                            slotProps={{ primary: { sx: { whiteSpace: 'normal', wordBreak: 'break-word' } } }}
                        />
                    </MenuItem>
                ))}
                {!isLoading && shouldUseManagerNotifications && managerTsNotifications.map((item) => (
                    <MenuItem key={item.id} onClick={() => handleManagerTimesheetClick(item.id)}>
                        <ListItemIcon>
                            <CircleRoundedIcon sx={{ fontSize: 10, color: 'error.main' }} />
                        </ListItemIcon>
                        <ListItemText
                            primary={`${item.status === 'Resubmitted' ? 'Resubmitted' : 'New'} timesheet from ${item.employeeName}`}
                            secondary={`Submitted ${formatChangedAt(item.submittedAt ?? item.createdAt)}`}
                        />
                    </MenuItem>
                ))}
                {!isLoading && shouldUseManagerNotifications && managerTaskNotifications.map((task) => (
                    <MenuItem key={`task-${task.id}`} onClick={() => handleManagerTaskClick(taskConfirmReadKey(task))}>
                        <ListItemIcon>
                            <CircleRoundedIcon sx={{ fontSize: 10, color: 'warning.main' }} />
                        </ListItemIcon>
                        <ListItemText
                            primary={`${task.title} is waiting for your confirmation`}
                            secondary={`Marked done ${formatChangedAt(task.updatedAtUtc)}`}
                            slotProps={{ primary: { sx: { whiteSpace: 'normal', wordBreak: 'break-word' } } }}
                        />
                    </MenuItem>
                ))}
                {!isLoading && shouldUseEmployeeNotifications && employeeMerged.map((entry) => {
                    const isRecent = entry.ts >= recentThreshold
                    if (entry.kind === 'leave') {
                        const item = entry.item
                        const isUnread = !readEmployeeSet.has(item.id)
                        return (
                            <MenuItem key={`leave-${item.id}`} onClick={() => handleEmployeeClick(item.id, item.annualLeaveId)}>
                                <ListItemIcon>
                                    <CircleRoundedIcon sx={{ fontSize: 10, color: isUnread && isRecent ? 'error.main' : 'divider' }} />
                                </ListItemIcon>
                                <ListItemText
                                    primary={isExpiredReturn(item)
                                        ? 'Leave cancelled — not resubmitted before it started'
                                        : `Leave ${statusPhrase(item.newStatus)}`}
                                    secondary={`Updated ${formatChangedAt(item.changedAt)}`}
                                />
                            </MenuItem>
                        )
                    }
                    const item = entry.item
                    const isUnread = !readEmployeeTsSet.has(item.id)
                    return (
                        <MenuItem key={`ts-${item.id}`} onClick={() => handleEmployeeTsClick(item.id)}>
                            <ListItemIcon>
                                <CircleRoundedIcon sx={{ fontSize: 10, color: isUnread && isRecent ? 'error.main' : 'divider' }} />
                            </ListItemIcon>
                            <ListItemText
                                primary={`Timesheet ${item.newStatus.toLowerCase()}${item.comment ? ` — "${item.comment}"` : ''}`}
                                secondary={`Updated ${formatChangedAt(item.changedAt)}`}
                            />
                        </MenuItem>
                    )
                })}
            </Menu>
        </Box>
    )
})

export default Topbar
