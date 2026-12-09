import { statusChipLabel } from './approval-stage'
import { csvText } from './csv'
import type { AnnualLeave, LeaveStatusHistory, LeaveType } from './types'

const DURATION_LABELS: Record<string, string> = {
    Full: 'Full day',
    HalfDayMorning: 'Half day (AM)',
    HalfDayAfternoon: 'Half day (PM)',
}

/**
 * The leave requests as CSV, one row per request, in the order given (Leave
 * Management passes the rows it is showing, so the file matches the filters).
 * Dates are `YYYY-MM-DD`. "Last decision" is the most recent status change and
 * its comment — who approved, rejected or cancelled it, and why.
 *
 * The employee's own `reason` is left out on purpose: the apply form promises it
 * reaches the person deciding the request and nobody else, and a file is easily
 * forwarded.
 */
export function leavesToCsv(
    leaves: readonly AnnualLeave[],
    leaveTypeById: ReadonlyMap<number, LeaveType>,
    histories: readonly LeaveStatusHistory[] = [],
): string {
    const latest = new Map<string, LeaveStatusHistory>()
    for (const h of histories) {
        const prev = latest.get(h.annualLeaveId)
        if (!prev || new Date(h.changedAt) > new Date(prev.changedAt)) latest.set(h.annualLeaveId, h)
    }

    const columns: { header: string; value: (l: AnnualLeave) => string }[] = [
        { header: 'Employee', value: (l) => csvText(l.employeeName) },
        { header: 'Department', value: (l) => csvText(l.departmentName?.trim() || 'No department') },
        { header: 'Leave type', value: (l) => csvText(l.leaveTypeId != null ? leaveTypeById.get(l.leaveTypeId)?.name : '') },
        { header: 'Start date', value: (l) => l.startDate.slice(0, 10) },
        { header: 'End date', value: (l) => l.endDate.slice(0, 10) },
        { header: 'Duration', value: (l) => csvText(DURATION_LABELS[l.duration] ?? l.duration) },
        { header: 'Days', value: (l) => String(l.totalDays) },
        { header: 'Status', value: (l) => csvText(statusChipLabel(l.status)) },
        { header: 'Covered by', value: (l) => csvText(l.delegateName) },
        { header: 'Child', value: (l) => csvText(l.childName) },
        { header: 'Filed on', value: (l) => l.createdAt.slice(0, 10) },
        { header: 'Last decision by', value: (l) => csvText(latest.get(l.id)?.changedByUserName) },
        { header: 'Last decision on', value: (l) => latest.get(l.id)?.changedAt.slice(0, 10) ?? '' },
        { header: 'Decision comment', value: (l) => csvText(latest.get(l.id)?.comment) },
    ]
    return [columns.map((c) => c.header).join(','), ...leaves.map((l) => columns.map((c) => c.value(l)).join(','))].join('\r\n')
}
