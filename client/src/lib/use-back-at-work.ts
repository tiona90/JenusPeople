import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getAppSettings } from './api'
import { getHolidays } from './api/holidays'
import { nextWorkingDate } from './next-working-day'

/**
 * Returns a function giving the first working day after a leave's end date,
 * following the Organization working week and the public-holiday calendar.
 * Holidays for the end date's year and the next one are loaded (a leave ending
 * 31 December is back in January). Until they arrive it counts weekdays only.
 */
export function useBackAtWork(endIsos: string[]) {
    const { data: settings } = useQuery({ queryKey: ['appSettings'], queryFn: getAppSettings })
    const years = useMemo(() => {
        const set = new Set<number>()
        for (const iso of endIsos) {
            if (!iso) continue
            const y = Number(iso.slice(0, 4))
            if (Number.isFinite(y)) { set.add(y); set.add(y + 1) }
        }
        return [...set].sort()
    }, [endIsos])

    const { data: holidays } = useQuery({
        queryKey: ['holidays', 'back-at-work', years],
        queryFn: async () => (await Promise.all(years.map((y) => getHolidays(y)))).flat(),
        enabled: years.length > 0,
    })
    const holidaySet = useMemo(() => new Set((holidays ?? []).map((h) => h.date.slice(0, 10))), [holidays])

    return useMemo(
        () => (iso: string): Date => nextWorkingDate(iso, settings, holidaySet),
        [settings, holidaySet],
    )
}
