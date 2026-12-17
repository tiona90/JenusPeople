import { describe, expect, it } from 'vitest'
import type { AnnualLeave } from './types'
import { buildTimesheetAttention, describeTimesheetAttention, getDeadlineUtc, type TimesheetAttentionInput } from './timesheet-attention'

// Week of Mon 14 Dec 2026; the deadline is Fri 18 Dec 18:00 UTC.
const MON = '2026-12-14'
const PREV_MON = '2026-12-07'

function sheet(periodStart: string, status: 'Draft' | 'Submitted' | 'Approved' | 'Rejected' | 'Resubmitted', dailyHours: number[]) {
    return { periodStart: `${periodStart}T00:00:00`, status, dailyHours, totalHours: dailyHours.reduce((a, b) => a + b, 0) }
}

const submittedLastWeek = sheet(PREV_MON, 'Submitted', [8, 8, 8, 8, 8])

function run(over: Partial<TimesheetAttentionInput>) {
    return buildTimesheetAttention({
        timesheets: [submittedLastWeek],
        now: new Date(2026, 11, 16, 10, 0), // Wed 16 Dec, 10:00 local
        userId: 'u1',
        leaves: [],
        leaveTypes: [],
        holidays: new Set(),
        ...over,
    })
}

describe('buildTimesheetAttention — every working day', () => {
    it('flags today and the earlier days with no hours when no sheet exists', () => {
        const [item] = run({})
        expect(item).toMatchObject({ kind: 'missing-days', days: ['2026-12-14', '2026-12-15', '2026-12-16'], includesToday: true })
        expect(describeTimesheetAttention(item).tone).toBe('urgent')
    })

    it('asks only for today once the earlier days are saved as draft', () => {
        const items = run({ timesheets: [submittedLastWeek, sheet(MON, 'Draft', [8, 8, 0, 0, 0])] })
        expect(items).toHaveLength(1)
        expect(items[0]).toMatchObject({ kind: 'missing-days', days: ['2026-12-16'] })
        expect(describeTimesheetAttention(items[0])).toMatchObject({ label: "Log today's hours", tone: 'normal' })
    })

    it('says nothing once today is saved', () => {
        expect(run({ timesheets: [submittedLastWeek, sheet(MON, 'Draft', [8, 8, 8, 0, 0])] })).toEqual([])
    })

    it('skips full days of leave and public holidays, but not a half day', () => {
        const leaves = [
            { employeeId: 'u1', status: 'Approved', startDate: '2026-12-14T00:00:00', endDate: '2026-12-14T00:00:00', duration: 'Full', leaveTypeId: 1 },
            { employeeId: 'u1', status: 'Approved', startDate: '2026-12-16T00:00:00', endDate: '2026-12-16T00:00:00', duration: 'HalfDayMorning', leaveTypeId: 1 },
        ] as AnnualLeave[]
        const [item] = run({ leaves, holidays: new Set(['2026-12-15']) })
        expect(item).toMatchObject({ kind: 'missing-days', days: ['2026-12-16'] })
    })

    it('skips the days before the employment start date', () => {
        const [item] = run({ employmentStartDate: '2026-12-16' })
        expect(item).toMatchObject({ days: ['2026-12-16'] })
    })

    it('says nothing on a weekend day', () => {
        const items = run({ timesheets: [submittedLastWeek, sheet(MON, 'Submitted', [8, 8, 8, 8, 8])], now: new Date(2026, 11, 19, 10, 0) })
        expect(items).toEqual([])
    })

    it('leaves a rejected sheet to its own row', () => {
        expect(run({ timesheets: [submittedLastWeek, sheet(MON, 'Rejected', [0, 0, 0, 0, 0])] })).toEqual([])
    })

    it('asks for the submission on deadline day once every day is filled', () => {
        const items = run({
            timesheets: [submittedLastWeek, sheet(MON, 'Draft', [8, 8, 8, 8, 8])],
            now: new Date(2026, 11, 18, 9, 0),
        })
        expect(items).toHaveLength(1)
        expect(items[0].kind).toBe('submit-due')
    })
})

describe('buildTimesheetAttention — after the deadline', () => {
    it('flags last week still in draft', () => {
        const items = run({ timesheets: [sheet(PREV_MON, 'Draft', [8, 8, 8, 8, 8]), sheet(MON, 'Draft', [8, 8, 8, 0, 0])] })
        expect(items).toHaveLength(1)
        expect(items[0]).toMatchObject({ kind: 'overdue', weekStart: PREV_MON, status: 'Draft', hoursLogged: 40 })
        expect(describeTimesheetAttention(items[0]).tone).toBe('urgent')
    })

    it('flags last week when nothing was ever saved for it', () => {
        const items = run({ timesheets: [sheet(MON, 'Draft', [8, 8, 8, 0, 0])] })
        expect(items).toEqual([expect.objectContaining({ kind: 'overdue', weekStart: PREV_MON, status: null })])
    })

    it('does not chase a week spent entirely on leave', () => {
        const leaves = [{ employeeId: 'u1', status: 'Approved', startDate: '2026-12-07T00:00:00', endDate: '2026-12-11T00:00:00', duration: 'Full', leaveTypeId: 1 }] as AnnualLeave[]
        expect(run({ timesheets: [sheet(MON, 'Draft', [8, 8, 8, 0, 0])], leaves })).toEqual([])
    })

    it('turns this week overdue once its own deadline passes, replacing the daily row', () => {
        const items = run({
            timesheets: [submittedLastWeek, sheet(MON, 'Draft', [8, 8, 8, 8, 0])],
            now: new Date(Date.UTC(2026, 11, 18, 19, 0)),
        })
        expect(items).toEqual([expect.objectContaining({ kind: 'overdue', weekStart: MON, status: 'Draft' })])
    })
})

describe('getDeadlineUtc', () => {
    it('places the deadline on the configured weekday and UTC time', () => {
        expect(getDeadlineUtc(`${MON}T00:00:00`, 'thu', '16:30').toISOString()).toBe('2026-12-17T16:30:00.000Z')
    })
})
