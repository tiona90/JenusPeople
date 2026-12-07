/**
 * The pooled (annual-leave) balance a request is measured against, per leave year —
 * the client mirror of `AnnualLeaveBalanceCalculator.CheckSufficientBalanceAsync`.
 *
 * The server splits a request at the leave-year boundary and checks each part
 * against *that* year's entitlement minus the approved leave falling in it. The
 * apply page used to quote only this year's remaining days, so once next-year
 * requests opened (`LeaveYearBoundaryRule`) a February request was shown as
 * "-4 / 13.5 — not enough balance" against a year it never touches, while next
 * year's full allowance sat unused. Keep the two in step.
 *
 * Dates are ISO `YYYY-MM-DD` strings throughout and compared as strings, so no
 * time zone can move a day across the boundary.
 */

export interface PooledLeave {
    startDate: string
    endDate: string
    /** The server's charged figure (holidays and half days already applied). */
    totalDays: number
}

export interface LeaveYearBalance {
    /** The calendar year the leave year starts in, as `GetLeaveYearKey` returns it. */
    yearKey: number
    /** First and last day of the leave year, ISO. */
    start: string
    end: string
    entitlement: number
    /** Approved pooled leave already charged to this leave year. */
    used: number
    /** What this request charges to this leave year. */
    requested: number
    /** `entitlement - used - requested`; negative when the request does not fit. */
    after: number
}

function pad(n: number) {
    return `${n}`.padStart(2, '0')
}

function clampMonth(startMonth: number) {
    return Math.min(12, Math.max(1, startMonth || 1))
}

export function leaveYearKeyOf(iso: string, startMonth: number): number {
    const year = Number(iso.slice(0, 4))
    const month = Number(iso.slice(5, 7))
    return month >= clampMonth(startMonth) ? year : year - 1
}

export function leaveYearBoundsOf(yearKey: number, startMonth: number): { start: string; end: string } {
    const m = clampMonth(startMonth)
    const start = `${yearKey}-${pad(m)}-01`
    // The day before the next leave year starts; Date.UTC handles month 13 and day 0.
    const last = new Date(Date.UTC(yearKey + 1, m - 1, 0))
    const end = `${last.getUTCFullYear()}-${pad(last.getUTCMonth() + 1)}-${pad(last.getUTCDate())}`
    return { start, end }
}

/** Weekdays from `start` to `end` inclusive that are not public holidays. */
export function workingDaysInRange(start: string, end: string, holidays: ReadonlySet<string>): number {
    if (!start || !end || end < start) return 0
    let count = 0
    const day = new Date(`${start}T00:00:00Z`)
    const last = new Date(`${end}T00:00:00Z`)
    while (day <= last) {
        const dow = day.getUTCDay()
        const iso = day.toISOString().slice(0, 10)
        if (dow !== 0 && dow !== 6 && !holidays.has(iso)) count++
        day.setUTCDate(day.getUTCDate() + 1)
    }
    return count
}

/**
 * One row per leave year the request touches — usually one, two across the year
 * end. `entitlementFor` gives each leave year's allowance (this year's from the
 * server, pro-rated for a first year; a later year's from the stored allowance).
 */
export function pooledBalancesByLeaveYear(args: {
    startDate: string
    endDate: string
    halfDay: boolean
    leaveYearStartMonth: number
    holidays: ReadonlySet<string>
    approved: readonly PooledLeave[]
    entitlementFor: (yearKey: number) => number
}): LeaveYearBalance[] {
    const { startDate, endDate, halfDay, leaveYearStartMonth, holidays, approved, entitlementFor } = args
    if (!startDate || !endDate || endDate < startDate) return []

    const rows: LeaveYearBalance[] = []
    const firstKey = leaveYearKeyOf(startDate, leaveYearStartMonth)
    const lastKey = leaveYearKeyOf(endDate, leaveYearStartMonth)
    for (let key = firstKey; key <= lastKey; key++) {
        const { start, end } = leaveYearBoundsOf(key, leaveYearStartMonth)
        const clipStart = startDate > start ? startDate : start
        const clipEnd = endDate < end ? endDate : end
        const working = workingDaysInRange(clipStart, clipEnd, holidays)
        // A half day is a single date, so it lands wholly in one leave year.
        const requested = halfDay ? (working > 0 ? 0.5 : 0) : working
        if (requested <= 0) continue

        let used = 0
        for (const leave of approved) {
            const ls = leave.startDate.slice(0, 10)
            const le = leave.endDate.slice(0, 10)
            if (le < start || ls > end) continue
            // Wholly inside: the server's own figure. Straddling the boundary: the
            // part inside this year, counted as the server counts it.
            used += ls >= start && le <= end
                ? leave.totalDays
                : workingDaysInRange(ls > start ? ls : start, le < end ? le : end, holidays)
        }

        const entitlement = entitlementFor(key)
        rows.push({ yearKey: key, start, end, entitlement, used, requested, after: entitlement - used - requested })
    }
    return rows
}

/** The leave year the request fits worst in — the one whose figure the summary quotes. */
export function tightestLeaveYear(rows: readonly LeaveYearBalance[]): LeaveYearBalance | undefined {
    return rows.reduce<LeaveYearBalance | undefined>((worst, row) => (!worst || row.after < worst.after ? row : worst), undefined)
}
