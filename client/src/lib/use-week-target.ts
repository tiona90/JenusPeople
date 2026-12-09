import { useCallback, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getAnnualLeaves, getAppSettings, getEmployeeProfiles, getLeaveTypes } from './api'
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

    const weekly = settings?.weeklyHoursTarget || 40
    const userByProfile = useMemo(
        () => new Map((profiles ?? []).map((p) => [p.id, p.userId])),
        [profiles],
    )

    const forUser = useCallback(
        (userId: string | undefined, weekStart: string): WeekTarget =>
            userId
                ? employeeWeekTarget(weekStart, userId, leaves ?? [], leaveTypes ?? [], weekly)
                : { hours: weekly, days: 5 },
        [leaves, leaveTypes, weekly],
    )

    const forSheet = useCallback(
        (ts: { employeeId: string; periodStart: string }): WeekTarget =>
            forUser(userByProfile.get(ts.employeeId), ts.periodStart),
        [forUser, userByProfile],
    )

    return { weekly, forUser, forSheet }
}
