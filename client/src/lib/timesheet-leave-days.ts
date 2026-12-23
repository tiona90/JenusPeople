import type { AnnualLeave } from './types'
import type { LeaveType } from './types/leave-type'

/** What the timesheet editor says about one day the owner is on approved leave, of any type. */
export interface LeaveDay {
    /** "Annual Leave", or "Leave" when the type is unknown. */
    label: string
    /** A half day leaves the rest of the day to log; only a full day locks the card. */
    halfDay: 'AM' | 'PM' | null
}

/**
 * The owner's **approved** leave of any type, by `yyyy-MM-dd`, for the given days.
 * A request still waiting on a decision (Pending, AwaitingHrApproval) locks nothing
 * until it is approved; a rejected or cancelled one never does. Computed on every
 * read, so an approval locks the day the next time the page loads. Leave dates are calendar
 * dates, compared on their first ten characters like every other date on the
 * timesheet (never through `toISOString`, which slips a day east of UTC).
 */
export function leaveDaysFor(
    leaves: readonly AnnualLeave[],
    leaveTypes: readonly Pick<LeaveType, 'id' | 'name'>[],
    employeeId: string,
    days: readonly string[],
): Map<string, LeaveDay> {
    const out = new Map<string, LeaveDay>()
    for (const leave of leaves) {
        if (leave.employeeId !== employeeId || leave.status !== 'Approved') continue
        const start = leave.startDate.slice(0, 10)
        const end = leave.endDate.slice(0, 10)
        const label = leaveTypes.find((t) => t.id === leave.leaveTypeId)?.name || 'Leave'
        const halfDay = leave.duration === 'HalfDayMorning' ? 'AM'
            : leave.duration === 'HalfDayAfternoon' ? 'PM'
                : null
        for (const day of days) {
            if (day < start || day > end) continue
            // A full day wins over a half day filed for the same date.
            const existing = out.get(day)
            if (existing && existing.halfDay === null) continue
            out.set(day, { label, halfDay })
        }
    }
    return out
}

/**
 * The week's target once leave is taken out: `hoursPerDay` for every weekday
 * (the first five of `weekdays`), less a full day of leave and half of one for a
 * half day. A public holiday (`yyyy-MM-dd` in `holidays`) expects nothing. `days` is how many
 * weekdays still expect hours — a half day does.
 */
export function weekTarget(
    weekdays: readonly string[],
    leaveDays: ReadonlyMap<string, LeaveDay>,
    hoursPerDay = 8,
    holidays: ReadonlySet<string> = new Set(),
): { hours: number; days: number } {
    let hours = 0
    let days = 0
    for (const day of weekdays.slice(0, 5)) {
        // A public holiday expects no hours, leave or not.
        if (holidays.has(day)) continue
        const leave = leaveDays.get(day)
        if (!leave) { hours += hoursPerDay; days++ }
        else if (leave.halfDay) { hours += hoursPerDay / 2; days++ }
    }
    return { hours, days }
}

/** The seven `yyyy-MM-dd` days of the week starting on `weekStart` (its first ten characters). */
export function weekDays(weekStart: string): string[] {
    const [y, m, d] = weekStart.slice(0, 10).split('-').map(Number)
    return Array.from({ length: 7 }, (_, i) => {
        const day = new Date(y, m - 1, d + i)
        return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
    })
}

/**
 * One person's target for one week: the configured `weeklyHoursTarget` (spread over
 * Monday to Friday) less their approved leave in that week. The one figure every
 * screen that says "N hours to go" or "under target" should use.
 */
export function employeeWeekTarget(
    weekStart: string,
    employeeId: string,
    leaves: readonly AnnualLeave[],
    leaveTypes: readonly Pick<LeaveType, 'id' | 'name'>[],
    weeklyHoursTarget = 40,
    holidays: ReadonlySet<string> = new Set(),
): { hours: number; days: number } {
    const days = weekDays(weekStart)
    return weekTarget(days, leaveDaysFor(leaves, leaveTypes, employeeId, days), weeklyHoursTarget / 5, holidays)
}

/** The line under the day's name: "On leave · Sick Leave" or "Half day (AM) · Annual Leave". */
export function describeLeaveDay(day: LeaveDay): string {
    return day.halfDay ? `Half day (${day.halfDay}) · ${day.label}` : `On leave · ${day.label}`
}
