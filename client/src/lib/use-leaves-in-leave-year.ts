import { useMemo } from 'react'
import { useQueries } from '@tanstack/react-query'
import { getHolidays } from './api/holidays'
import { currentLeaveYear, holidayYearsNeeded, leavesInLeaveYear, localIsoDate, type LeaveLike } from './leave-year-usage'

/** Stable across renders while the data is unchanged: React Query shares structure for a `combine` defined once. */
const combineHolidayDates = (results: { data?: { date: string }[] }[]) =>
    results.flatMap((r) => (r.data ?? []).map((h) => h.date.slice(0, 10))).sort()

/**
 * `leavesInLeaveYear` for the leave year `today` falls in, with the holidays it
 * needs. Those are fetched only when an approved leave crosses the year boundary,
 * under the same `['holidays', year]` keys Apply Leave already uses, so the answer
 * is shared and a page with no such leave makes no request. Until they arrive a
 * crossing leave counts its weekdays — a figure that errs high, never low.
 *
 * Kept outside `lib/api` so a component test that mocks the whole index is not
 * asked for holidays it never defined.
 */
export function useLeavesInLeaveYear<T extends LeaveLike>(
    leaves: readonly T[],
    today: Date,
    leaveYearStartMonth: number,
): T[] {
    const startMonth = leaveYearStartMonth || 1
    // Keyed by the date, not the Date: a caller may pass a new Date on every render.
    const todayIso = localIsoDate(today)
    const year = useMemo(() => currentLeaveYear(todayIso, startMonth), [todayIso, startMonth])
    const years = useMemo(() => holidayYearsNeeded(leaves, year), [leaves, year])

    const holidayDates = useQueries({
        queries: years.map((y) => ({
            queryKey: ['holidays', y],
            queryFn: () => getHolidays(y),
            staleTime: 60 * 60 * 1000,
        })),
        combine: combineHolidayDates,
    })
    const holidays = useMemo(() => new Set(holidayDates), [holidayDates])

    return useMemo(() => leavesInLeaveYear(leaves, year, holidays), [leaves, year, holidays])
}
