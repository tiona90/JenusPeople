export type AttendanceStatus = 'out' | 'in' | 'break' | 'done'

export type AttendanceEventType =
    | 'check-in'
    | 'check-out'
    | 'break-start'
    | 'break-end'
    | 'auto-break-start'
    | 'auto-break-end'

export interface AttendanceEvent {
    id: string
    at: string
    type: AttendanceEventType
}

export interface AttendanceToday {
    date: string
    status: AttendanceStatus
    checkInAt: string | null
    checkOutAt: string | null
    onBreakSince: string | null
    totalBreakMinutes: number
    workedMinutes: number
    events: AttendanceEvent[]
    isAutoBreak: boolean
    /**
     * The break taken against the break the Organization settings allow for,
     * decided by the server (WorkingDaySchedule.BreakVariance): positive minutes
     * over, negative minutes under, 0 exactly on it, and null when there is
     * nothing to say — no break configured, or a day still open that has not gone
     * over yet. Optional so an API predating the field reads as nothing to say.
     */
    breakVarianceMinutes?: number | null
    /**
     * Minutes between a check-out and the next check-in earlier today: neither
     * work nor break. Optional so an API predating the field reads as 0.
     */
    gapMinutes?: number
}

export type AttendanceHistoryStatus = 'complete' | 'in-progress' | 'missing-checkout' | 'late' | 'absent' | 'short' | 'leave' | 'off'

export interface AttendanceHistoryDay {
    date: string
    status: AttendanceHistoryStatus
    checkInAt: string | null
    checkOutAt: string | null
    totalBreakMinutes: number
    workedMinutes: number
    /** See AttendanceToday.breakVarianceMinutes. */
    breakVarianceMinutes?: number | null
    /**
     * Minutes under the day's target beyond the grace, decided by the server
     * (DailyHoursRule): working hours net of the break, halved for a half day of
     * approved leave. Null when there is nothing to say; optional for an older API.
     */
    shortByMinutes?: number | null
    /** Approved full-day leave. */
    onLeave?: boolean
    /** The minutes the day asked for; null on leave, a day off, or with no schedule. */
    targetMinutes?: number | null
    /** Checked in past the start plus the late grace, whatever the day's status (a short or still-open day can be late too). */
    checkInLate?: boolean
}

export type TeamMemberStatus = 'in' | 'break' | 'out' | 'leave'

export interface TeamMemberAttendance {
    employeeId: string
    employeeName: string
    departmentName: string
    jobTitle: string | null
    status: TeamMemberStatus
    checkInAt: string | null
    workedMinutes: number
    onBreakSince: string | null
    todayNote: string
    isAutoBreak: boolean
    /** Break taken so far today, a running break included. */
    breakMinutes?: number
    /** See AttendanceToday.breakVarianceMinutes. */
    breakVarianceMinutes?: number | null
}

export interface WeekDayHours {
    date: string
    workedMinutes: number | null
    note: string | null
    /** See AttendanceHistoryDay.shortByMinutes. */
    shortByMinutes?: number | null
    /** See AttendanceHistoryDay.onLeave. */
    onLeave?: boolean
}

export interface TeamWeekRow {
    employeeId: string
    employeeName: string
    days: WeekDayHours[]
    totalMinutes: number
}

export interface ShortDay {
    employeeId: string
    employeeName: string
    departmentName: string
    workedMinutes: number
    shortByMinutes: number
}

export interface TeamAttendance {
    members: TeamMemberAttendance[]
    week: TeamWeekRow[]
    /** The previous working day `shortDays` judges ("yyyy-MM-dd"). */
    shortDaysDate?: string | null
    shortDays?: ShortDay[] | null
}

export interface MemberCheckInDay {
    date: string
    checkInMinutesFromMidnight: number | null
}

export interface TeamMemberHistory {
    employeeId: string
    employeeName: string
    days: MemberCheckInDay[]
}

export interface TeamHistory {
    members: TeamMemberHistory[]
}

export interface DepartmentAttendance {
    name: string
    total: number
    in: number
    break: number
    out: number
    leave: number
    totalMinutes: number
    avgMinutes: number
    /** The people behind the counts; missing from an older API. */
    members?: DepartmentMemberAttendance[] | null
}

/**
 * One person on Company Attendance's department breakdown. The row's Off column
 * is `done` plus `not-in`, split here because "went home" and "never came" are
 * different news. Leave outranks attendance, as in the counts.
 */
export type DepartmentMemberStatus = 'in' | 'break' | 'done' | 'not-in' | 'leave'

export interface DepartmentMemberAttendance {
    employeeId: string
    employeeName: string
    jobTitle: string | null
    status: DepartmentMemberStatus
    checkInAt: string | null
    checkOutAt: string | null
    onBreakSince: string | null
    isAutoBreak: boolean
    workedMinutes: number
    /** Break taken so far today, a running break included. */
    breakMinutes: number
    /** See AttendanceToday.breakVarianceMinutes. */
    breakVarianceMinutes: number | null
    /** Minutes past the configured start; null when on time or not checked in. */
    lateMinutes: number | null
}

export interface RecentActivity {
    employeeName: string
    departmentName: string
    action: string
    at: string | null
    minutesAgo: number | null
    // On a break's end only: minutes over the break allowance the day's break stood
    // at that moment. Missing or null (an older API, any other row, within the
    // allowance, no break configured) says nothing.
    breakVarianceMinutes?: number | null
}

// Presence for today, keyed by Identity user id. Online means "checked in and
// not yet checked out"; away means "on break"; everything else is offline.
export type PresenceStatus = 'online' | 'away' | 'offline'

export interface UserPresence {
    userId: string
    status: PresenceStatus
    checkInAt: string | null
    lastActivityAt: string | null
    isAutoBreak: boolean
}

export type IssueSeverity = 'danger' | 'warning' | 'info' | 'success'

export interface AttendanceIssue {
    severity: IssueSeverity
    title: string
    detail: string
}

export interface CompanyAttendance {
    total: number
    in: number
    break: number
    out: number
    leave: number
    totalMinutesToday: number
    avgMinutesToday: number
    departments: DepartmentAttendance[]
    recent: RecentActivity[]
    issues: AttendanceIssue[]
}
