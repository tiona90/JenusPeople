import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getAnnualLeaves, getAppSettings, getHolidays, getLeaveTypes, getMyTimesheets } from './api'
import { buildTimesheetAttention, type TimesheetAttention } from './timesheet-attention'

/**
 * The viewer's own timesheet rows for the dashboard's attention card — see
 * `buildTimesheetAttention`. Shares the query keys the dashboards already use, so
 * nothing is fetched twice. Holidays for this year and last (a week can straddle
 * New Year) are read from the same `['holidays', year]` keys as Apply Leave.
 */
export function useTimesheetAttention(
    user: { id: string; employmentStartDate?: string | null },
    /** The caller's ticking clock (ms), so the deadline flips without a reload. */
    nowMs: number,
): TimesheetAttention[] {
    const { data: timesheets } = useQuery({ queryKey: ['timesheets', 'mine'], queryFn: () => getMyTimesheets() })
    const { data: leaves } = useQuery({ queryKey: ['annualLeaves'], queryFn: getAnnualLeaves })
    const { data: leaveTypes } = useQuery({ queryKey: ['leaveTypes'], queryFn: getLeaveTypes })
    const { data: settings } = useQuery({ queryKey: ['appSettings'], queryFn: getAppSettings })
    const year = new Date(nowMs).getFullYear()
    const { data: holidaysThisYear } = useQuery({ queryKey: ['holidays', year], queryFn: () => getHolidays(year), staleTime: 60 * 60 * 1000 })
    const { data: holidaysLastYear } = useQuery({ queryKey: ['holidays', year - 1], queryFn: () => getHolidays(year - 1), staleTime: 60 * 60 * 1000 })

    const minute = Math.floor(nowMs / 60_000)
    return useMemo(() => {
        if (!timesheets) return []
        const holidays = new Set([...(holidaysThisYear ?? []), ...(holidaysLastYear ?? [])].map((h) => h.date.slice(0, 10)))
        return buildTimesheetAttention({
            timesheets,
            now: new Date(minute * 60_000),
            userId: user.id,
            leaves: leaves ?? [],
            leaveTypes: leaveTypes ?? [],
            holidays,
            deadlineDay: settings?.timesheetSubmissionDeadlineDay,
            deadlineTime: settings?.timesheetSubmissionDeadlineTime,
            employmentStartDate: user.employmentStartDate,
        })
    }, [timesheets, leaves, leaveTypes, settings, holidaysThisYear, holidaysLastYear, minute, user.id, user.employmentStartDate])
}
