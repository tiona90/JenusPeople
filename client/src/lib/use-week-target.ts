import { useCallback, useMemo } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { getAnnualLeaves, getAppSettings, getEmployeeProfiles, getHolidays, getLeaveTypes } from './api'
import { employeeWeekTarget } from './timesheet-leave-days'

export interface WeekTarget {
    /** Hours expected that week: the configured weekly target less approved leave. */
    hours: number
    /** Weekdays still expecting hours (a half day of leave still does). */
    days: number
}

/**
 * The weekly hours target, net of approved leave, for any timesheet on screen.
 * Every page that says "N hours to go", "of 40h" or "under target" asks this, so
 * a week with a day of leave reads 32h everywhere rather than 40h on one page.
 *
 * `forSheet` takes a timesheet, whose `employeeId` is the **profile** id; `forUser`
 * takes a user id, which is what a leave's `employeeId` holds. The queries share
 * the keys the leave and dashboard pages already use, so nothing is fetched twice.
 * Kept outside `lib/api` so a component test that mocks the whole index still
 * controls it; a mocked query that returns nothing reads as no leave.
 */
export function useWeekTarget() {
    const { data: leaves } = useQuery({ queryKey: ['annualLeaves'], queryFn: getAnnualLeaves })
    const { data: leaveTypes } = useQuery({ queryKey: ['leaveTypes'], queryFn: getLeaveTypes })
    const { data: profiles } = useQuery({ queryKey: ['employeeProfiles'], queryFn: getEmployeeProfiles })
    const { data: settings } = useQuery({ queryKey: ['appSettings'], queryFn: getAppSettings })

    // Public holidays expect no hours; the weeks on screen sit around today, so last, this and next year.
    const thisYear = new Date().getFullYear()
    const holidayResults = useQueries({
        queries: [thisYear - 1, thisYear, thisYear + 1].map((y) => ({
            queryKey: ['holidays', y],
            queryFn: () => getHolidays(y),
        })),
    })
    const holidayData = holidayResults.map((r) => r.data)
    const holidays = useMemo(
        () => new Set(holidayData.flatMap((list) => (list ?? []).map((h) => h.date.slice(0, 10)))),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        holidayData,
    )

    const weekly = settings?.weeklyHoursTarget || 40
    const userByProfile = useMemo(
        () => new Map((profiles ?? []).map((p) => [p.id, p.userId])),
        [profiles],
    )

    const forUser = useCallback(
        (userId: string | undefined, weekStart: string): WeekTarget =>
            userId
                ? employeeWeekTarget(weekStart, userId, leaves ?? [], leaveTypes ?? [], weekly, holidays)
                : { hours: weekly, days: 5 },
        [leaves, leaveTypes, weekly, holidays],
    )

    const forSheet = useCallback(
        (ts: { employeeId: string; periodStart: string }): WeekTarget =>
            forUser(userByProfile.get(ts.employeeId), ts.periodStart),
        [forUser, userByProfile],
    )

    return { weekly, holidays, forUser, forSheet }
}
