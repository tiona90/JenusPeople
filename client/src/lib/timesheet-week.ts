import type { Timesheet, TimesheetStatus } from './types/timesheet'

/**
 * Whether the owner may take their own submission back to add hours — the mirror of
 * `RecallTimesheet` on the server: a sheet still waiting for review (Submitted or
 * Resubmitted), or a manager's self-certified approval, which nobody else signed off.
 * An approval somebody else gave is HR's to reopen.
 */
export function canRecallTimesheet(ts: Pick<Timesheet, 'status' | 'selfCertified'> | null | undefined): boolean {
    if (!ts) return false
    if (ts.status === 'Submitted' || ts.status === 'Resubmitted') return true
    return ts.status === 'Approved' && ts.selfCertified === true
}

/**
 * The note on a weekend day that has not happened yet. Weekend work is logged once it
 * is done; the week may already be submitted by then, so say how to get it back.
 */
export function weekendLockedNote(status: TimesheetStatus | null | undefined): string {
    const editable = !status || status === 'Draft' || status === 'Rejected'
    return editable
        ? 'Locked · opens on the day — log weekend work once it is done'
        : 'Locked · opens on the day — recall the week to add weekend hours'
}

/**
 * The My Timesheets button that opens the editor on the current week, worded for
 * what the editor will let them do there: start a week with no sheet, continue
 * one they can still edit (a rejected one is theirs to fix), or view one that is
 * with the approver or done. The same editability the editor uses (`isEditable`
 * in NewTimesheetPage: Draft, Rejected, or no sheet).
 */
export function thisWeekActionLabel(status: TimesheetStatus | null | undefined): 'Start this week' | 'Continue this week' | 'View this week' {
    if (!status) return 'Start this week'
    return status === 'Draft' || status === 'Rejected' ? 'Continue this week' : 'View this week'
}
