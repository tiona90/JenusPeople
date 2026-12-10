import type { LeaveDurationValue } from './half-day'

/**
 * Month-by-month leave for My Leave's "leave activity" strip.
 *
 * It counts the way the server charges (`CalculateChargeableDays`): weekends and
 * public holidays cost nothing, and a half day costs 0.5. It used to count every
 * weekday as 1, so a leave over a public holiday read a day high and a half day
 * read as a whole one — next to a balance card that said otherwise.
 *
 * Approved and still-open requests are kept apart: only approved days are leave
 * taken or booked; open ones are a request that may yet be refused.
 *
 * Dates are ISO `YYYY-MM-DD` strings walked in UTC, so no time zone moves a day.
 */

export interface ActivityLeave {
    startDate: string
    endDate: string
    duration?: LeaveDurationValue
    /** Approved leave, or an open request still awaiting a decision. */
    approved: boolean
    /** The leave type's palette key; see `leaveTypeKey`. */
    typeKey: string
}

export interface MonthActivity {
    approved: number
    pending: number
    /** Approved days plus pending days. */
    total: number
    /** The type with the most days in the month, or null for an empty month. */
    dominant: string | null
    /** Days per type, approved and pending together. */
    perType: Map<string, number>
}

export function buildYearActivity(
    leaves: readonly ActivityLeave[],
    year: number,
    holidays: ReadonlySet<string> = new Set(),
): MonthActivity[] {
    const months: MonthActivity[] = Array.from({ length: 12 }, () => ({
        approved: 0, pending: 0, total: 0, dominant: null, perType: new Map<string, number>(),
    }))

    for (const leave of leaves) {
        const weight = leave.duration && leave.duration !== 'Full' ? 0.5 : 1
        const day = new Date(`${leave.startDate.slice(0, 10)}T00:00:00Z`)
        const last = new Date(`${leave.endDate.slice(0, 10)}T00:00:00Z`)
        while (day <= last) {
            const dow = day.getUTCDay()
            if (day.getUTCFullYear() === year && dow !== 0 && dow !== 6
                && !holidays.has(day.toISOString().slice(0, 10))) {
                const month = months[day.getUTCMonth()]
                if (leave.approved) month.approved += weight
                else month.pending += weight
                month.total += weight
                month.perType.set(leave.typeKey, (month.perType.get(leave.typeKey) ?? 0) + weight)
            }
            day.setUTCDate(day.getUTCDate() + 1)
        }
    }

    for (const month of months) {
        let max = 0
        for (const [key, days] of month.perType) {
            if (days > max) { max = days; month.dominant = key }
        }
    }
    return months
}

/** 1 → "1 day", 0.5 → "0.5 day", 3 → "3 days". */
export function daysLabel(days: number): string {
    return `${days} day${days === 1 || days === 0.5 ? '' : 's'}`
}
