import { leaveYearBoundsOf, leaveYearKeyOf, workingDaysInRange } from './leave-year-balance'

/**
 * Which approved leave counts against the *current leave year*, and how much of it.
 *
 * The balance cards on the Dashboard, My Leave and Apply Leave used to ask "does the
 * leave start in this calendar year?" and add its whole `totalDays`. Two ways that
 * disagrees with the server, which charges each leave year separately
 * (`AnnualLeaveBalanceCalculator`, `CalculateChargeableDaysInLeaveYear`):
 *
 * - A leave over the year end — 28 Dec to 8 Jan — counted wholly in the year it
 *   started in, so January's days came off December's year and next year's card
 *   opened with days the server had already charged to it.
 * - The year was the calendar year whatever the leave-year start month, so with an
 *   April start the cards flipped on 1 January while the server flips in April.
 *
 * `leavesInLeaveYear` keeps a leave that overlaps the year and, when it crosses
 * the boundary, replaces `totalDays` with what falls inside — working days, public
 * holidays excluded, as the server counts them. A leave wholly inside keeps the
 * server's own figure. A half day is a single date, so it never crosses.
 *
 * Dates are ISO `YYYY-MM-DD` strings compared as strings (the API's `T00:00:00` tail
 * is cut off), so no time zone can move a day across the boundary.
 */

export interface LeaveLike {
    startDate: string
    endDate: string
    totalDays: number
}

export interface LeaveYearWindow {
    /** As `GetLeaveYearKey` returns it: the calendar year the leave year starts in. */
    key: number
    start: string
    end: string
}

function pad(n: number) {
    return `${n}`.padStart(2, '0')
}

/** A local date as `YYYY-MM-DD`; never `toISOString`, which reads local midnight back as yesterday east of Greenwich. */
export function localIsoDate(d: Date): string {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** The leave year the ISO date `todayIso` falls in. */
export function currentLeaveYear(todayIso: string, leaveYearStartMonth: number): LeaveYearWindow {
    const key = leaveYearKeyOf(todayIso, leaveYearStartMonth)
    return { key, ...leaveYearBoundsOf(key, leaveYearStartMonth) }
}

function day(iso: string) {
    return iso.slice(0, 10)
}

function overlaps(leave: LeaveLike, year: LeaveYearWindow) {
    return day(leave.startDate) <= year.end && day(leave.endDate) >= year.start
}

function crosses(leave: LeaveLike, year: LeaveYearWindow) {
    return day(leave.startDate) < year.start || day(leave.endDate) > year.end
}

/** The part of a leave inside the window, as ISO dates. */
function clipped(leave: LeaveLike, year: LeaveYearWindow) {
    const start = day(leave.startDate)
    const end = day(leave.endDate)
    return { start: start > year.start ? start : year.start, end: end < year.end ? end : year.end }
}

/**
 * The calendar years whose holidays are needed to count the in-year part of the
 * leaves that cross the boundary — empty when none does, which is nearly always, so
 * a page asks for no holidays at all.
 */
export function holidayYearsNeeded(leaves: readonly LeaveLike[], year: LeaveYearWindow): number[] {
    const years = new Set<number>()
    for (const leave of leaves) {
        if (!overlaps(leave, year) || !crosses(leave, year)) continue
        const { start, end } = clipped(leave, year)
        for (let y = Number(start.slice(0, 4)); y <= Number(end.slice(0, 4)); y++) years.add(y)
    }
    return [...years].sort((a, b) => a - b)
}

/**
 * The leaves that touch `year`, each carrying only the days charged inside it.
 * `holidays` is the set of public-holiday dates (ISO) for `holidayYearsNeeded`.
 */
export function leavesInLeaveYear<T extends LeaveLike>(
    leaves: readonly T[],
    year: LeaveYearWindow,
    holidays: ReadonlySet<string> = new Set(),
): T[] {
    const result: T[] = []
    for (const leave of leaves) {
        if (!overlaps(leave, year)) continue
        if (!crosses(leave, year)) {
            result.push(leave)
            continue
        }
        const { start, end } = clipped(leave, year)
        result.push({ ...leave, totalDays: workingDaysInRange(start, end, holidays) })
    }
    return result
}
