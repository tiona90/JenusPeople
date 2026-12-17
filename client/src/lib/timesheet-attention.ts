import type { AnnualLeave, Timesheet } from './types'
import type { LeaveType } from './types/leave-type'
import { leaveDaysFor, weekDays } from './timesheet-leave-days'
import { localIsoDate } from './leave-year-usage'

/**
 * What the dashboard's "Things needing your attention" card says about the
 * viewer's **own** timesheet. People fill the week in day by day, saving it as a
 * draft, and submit it at the end of the week, so the card asks two things:
 *
 * - **every working day**: has anything been saved for today (and the earlier
 *   days of this week)? A day with no hours is flagged until hours are saved,
 *   whatever the sheet's status, as long as the week is not yet submitted;
 * - **after the deadline**: was the week submitted? A week whose submission
 *   deadline (`AppSettings.timesheetSubmissionDeadlineDay`/`Time`, UTC) has passed
 *   while its sheet is still a Draft — or was never started — is overdue.
 *
 * A day that expects no hours is never flagged: a Saturday or Sunday, a public
 * holiday, a full day of approved leave, or a day before the employment start
 * date. A rejected sheet is left out — the card already has its own row for one.
 */

export const DEFAULT_DEADLINE_DAY = 'fri'
export const DEFAULT_DEADLINE_TIME = '18:00'

// periodStart is always a Monday, so the index is the offset to the deadline weekday.
const DAY_OFFSET: Record<string, number> = { mon: 0, tue: 1, wed: 2, thu: 3, fri: 4, sat: 5, sun: 6 }

/** The submission deadline (UTC) for the week starting `periodStart`. */
export function getDeadlineUtc(periodStart: string, deadlineDay: string, deadlineTime: string): Date {
    const offset = DAY_OFFSET[deadlineDay] ?? DAY_OFFSET[DEFAULT_DEADLINE_DAY]
    const [h, m] = deadlineTime.split(':').map(Number)
    const [y, mo, d] = periodStart.slice(0, 10).split('-').map(Number)
    return new Date(Date.UTC(y, mo - 1, d + offset, Number.isFinite(h) ? h : 18, Number.isFinite(m) ? m : 0))
}

const SUBMITTED: ReadonlySet<Timesheet['status']> = new Set(['Submitted', 'Approved', 'Resubmitted'])

export type TimesheetAttention =
    | {
        kind: 'missing-days'
        weekStart: string
        /** `yyyy-MM-dd`, oldest first; may include today. */
        days: string[]
        includesToday: boolean
        hoursLogged: number
        deadline: Date
    }
    | {
        kind: 'submit-due'
        weekStart: string
        hoursLogged: number
        deadline: Date
    }
    | {
        kind: 'overdue'
        weekStart: string
        /** Draft when a sheet was saved, null when the week was never started. */
        status: 'Draft' | null
        hoursLogged: number
        deadline: Date
    }

export interface TimesheetAttentionInput {
    /** The viewer's own sheets. */
    timesheets: readonly Pick<Timesheet, 'periodStart' | 'status' | 'dailyHours' | 'totalHours'>[]
    now: Date
    /** The viewer's user id, as an AnnualLeave's employeeId holds it. */
    userId: string
    leaves: readonly AnnualLeave[]
    leaveTypes: readonly Pick<LeaveType, 'id' | 'name'>[]
    /** Public holidays as `yyyy-MM-dd`. */
    holidays: ReadonlySet<string>
    deadlineDay?: string
    deadlineTime?: string
    employmentStartDate?: string | null
}

function mondayIso(d: Date): string {
    const m = new Date(d.getFullYear(), d.getMonth(), d.getDate())
    const dow = m.getDay()
    m.setDate(m.getDate() + (dow === 0 ? -6 : 1 - dow))
    return localIsoDate(m)
}

function addDaysIso(iso: string, n: number): string {
    const [y, m, d] = iso.split('-').map(Number)
    return localIsoDate(new Date(y, m - 1, d + n))
}

export function buildTimesheetAttention(input: TimesheetAttentionInput): TimesheetAttention[] {
    const { timesheets, now, userId, leaves, leaveTypes, holidays } = input
    const deadlineDay = input.deadlineDay || DEFAULT_DEADLINE_DAY
    const deadlineTime = input.deadlineTime || DEFAULT_DEADLINE_TIME
    const startedOn = input.employmentStartDate?.slice(0, 10) ?? null
    const todayIso = localIsoDate(now)
    const sheetFor = (weekStart: string) => timesheets.find((t) => t.periodStart.slice(0, 10) === weekStart)

    /** Mon–Fri of the week that expect hours, up to and including `until`. */
    const expectedDays = (weekStart: string, until: string) => {
        const days = weekDays(weekStart).slice(0, 5)
        const leave = leaveDaysFor(leaves, leaveTypes, userId, days)
        return days.filter((day) =>
            day <= until
            && !holidays.has(day)
            && leave.get(day)?.halfDay !== null
            && (startedOn === null || day >= startedOn))
    }
    const hoursOn = (sheet: ReturnType<typeof sheetFor>, weekStart: string, day: string) => {
        const index = weekDays(weekStart).indexOf(day)
        return Number(sheet?.dailyHours?.[index] ?? 0)
    }

    const out: TimesheetAttention[] = []

    // Overdue: every unsubmitted draft past its deadline, plus the latest week past
    // its deadline when nothing at all was saved for it.
    const thisWeek = mondayIso(now)
    const latestPastDeadline = now > getDeadlineUtc(thisWeek, deadlineDay, deadlineTime) ? thisWeek : addDaysIso(thisWeek, -7)
    const overdueWeeks = new Set<string>()
    for (const t of timesheets) {
        const weekStart = t.periodStart.slice(0, 10)
        if (t.status !== 'Draft' || weekStart > latestPastDeadline) continue
        overdueWeeks.add(weekStart)
    }
    if (!sheetFor(latestPastDeadline) && expectedDays(latestPastDeadline, addDaysIso(latestPastDeadline, 6)).length > 0) {
        overdueWeeks.add(latestPastDeadline)
    }
    for (const weekStart of [...overdueWeeks].sort().reverse()) {
        const sheet = sheetFor(weekStart)
        out.push({
            kind: 'overdue',
            weekStart,
            status: sheet ? 'Draft' : null,
            hoursLogged: Number(sheet?.totalHours ?? 0),
            deadline: getDeadlineUtc(weekStart, deadlineDay, deadlineTime),
        })
    }

    // This week, while it is still open and not yet overdue.
    const current = sheetFor(thisWeek)
    if (!overdueWeeks.has(thisWeek) && !(current && (SUBMITTED.has(current.status) || current.status === 'Rejected'))) {
        const deadline = getDeadlineUtc(thisWeek, deadlineDay, deadlineTime)
        const hoursLogged = Number(current?.totalHours ?? 0)
        const missing = expectedDays(thisWeek, todayIso).filter((day) => hoursOn(current, thisWeek, day) <= 0)
        if (missing.length > 0) {
            out.unshift({ kind: 'missing-days', weekStart: thisWeek, days: missing, includesToday: missing.includes(todayIso), hoursLogged, deadline })
        } else if (current && localIsoDate(deadline) <= todayIso) {
            // Every day so far is filled and the deadline is today: time to submit.
            out.unshift({ kind: 'submit-due', weekStart: thisWeek, hoursLogged, deadline })
        }
    }

    return out
}

const dayName = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number)
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short' })
}
const weekRange = (weekStart: string) => {
    const [y, m, d] = weekStart.split('-').map(Number)
    const start = new Date(y, m - 1, d)
    const end = new Date(y, m - 1, d + 6)
    const sameMonth = start.getMonth() === end.getMonth()
    return `${start.toLocaleDateString('en-GB', sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' })}–${end.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
}
const deadlineLabel = (deadline: Date) =>
    `${deadline.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })} ${deadline.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
const listDays = (names: string[]) =>
    names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`

export interface TimesheetAttentionText {
    label: string
    sub: string
    tone: 'urgent' | 'normal'
}

/** The row's wording. */
export function describeTimesheetAttention(item: TimesheetAttention): TimesheetAttentionText {
    switch (item.kind) {
        case 'missing-days': {
            const past = item.days.filter((_, i) => !(item.includesToday && i === item.days.length - 1))
            const names = [...past.map(dayName), ...(item.includesToday ? ['today'] : [])]
            const label = past.length === 0 ? "Log today's hours" : `Log your hours for ${listDays(names)}`
            return {
                label,
                sub: `${past.length === 0 ? 'Nothing saved for today yet' : `${item.days.length} day${item.days.length === 1 ? '' : 's'} with no hours`} · save as draft · ${item.hoursLogged.toFixed(1)}h logged this week · submit by ${deadlineLabel(item.deadline)}`,
                tone: past.length > 0 ? 'urgent' : 'normal',
            }
        }
        case 'submit-due':
            return {
                label: "Submit this week's timesheet",
                sub: `${item.hoursLogged.toFixed(1)}h logged · due ${deadlineLabel(item.deadline)}`,
                tone: 'normal',
            }
        case 'overdue':
            return {
                label: `Timesheet for ${weekRange(item.weekStart)} not submitted`,
                sub: `${item.status === 'Draft' ? `Saved as draft · ${item.hoursLogged.toFixed(1)}h logged` : 'Not started'} · deadline was ${deadlineLabel(item.deadline)}`,
                tone: 'urgent',
            }
    }
}
