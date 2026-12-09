import { describe, expect, it } from 'vitest'
import type { AnnualLeave } from './types'
import { describeLeaveDay, employeeWeekTarget, leaveDaysFor, weekDays, weekTarget } from './timesheet-leave-days'

const WEEK = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']
const TYPES = [{ id: 1, name: 'Annual Leave' }, { id: 2, name: 'Sick Leave' }]

const leave = (over: Partial<AnnualLeave>): AnnualLeave => ({
    id: 'l1', employeeId: 'u1', leaveTypeId: 1, status: 'Approved', duration: 'Full',
    startDate: '2026-12-08T00:00:00', endDate: '2026-12-08T00:00:00',
    ...over,
} as AnnualLeave)

describe('leaveDaysFor', () => {
    it('marks each day of an approved leave inside the week, named by its type', () => {
        const days = leaveDaysFor([leave({ startDate: '2026-12-04', endDate: '2026-12-08' })], TYPES, 'u1', WEEK)
        expect([...days.keys()]).toEqual(['2026-12-07', '2026-12-08'])
        expect(days.get('2026-12-08')).toEqual({ label: 'Annual Leave', halfDay: null })
    })

    it('ignores leave that is not approved, and leave of somebody else', () => {
        const days = leaveDaysFor([
            leave({ status: 'Pending' }),
            leave({ status: 'AwaitingHrApproval' }),
            leave({ status: 'Rejected' }),
            leave({ status: 'Cancelled' }),
            leave({ employeeId: 'u2' }),
        ], TYPES, 'u1', WEEK)
        expect(days.size).toBe(0)
    })

    it('locks for any leave type, named by that type', () => {
        expect(leaveDaysFor([leave({ leaveTypeId: 2 })], TYPES, 'u1', WEEK).get('2026-12-08'))
            .toEqual({ label: 'Sick Leave', halfDay: null })
    })

    it('records a half day, and lets a full day on the same date win', () => {
        const half = leaveDaysFor([leave({ duration: 'HalfDayAfternoon' })], TYPES, 'u1', WEEK)
        expect(half.get('2026-12-08')).toEqual({ label: 'Annual Leave', halfDay: 'PM' })

        const both = leaveDaysFor([leave({ duration: 'HalfDayMorning' }), leave({ leaveTypeId: 2 })], TYPES, 'u1', WEEK)
        expect(both.get('2026-12-08')).toEqual({ label: 'Sick Leave', halfDay: null })
    })

    it('falls back to "Leave" when the type is unknown', () => {
        expect(leaveDaysFor([leave({ leaveTypeId: 99 })], TYPES, 'u1', WEEK).get('2026-12-08')?.label).toBe('Leave')
    })
})

describe('weekTarget', () => {
    it('is 40 hours over 5 days with no leave', () => {
        expect(weekTarget(WEEK, new Map())).toEqual({ hours: 40, days: 5 })
    })

    it('takes 8 hours and a day off for a full day, 4 hours for a half day', () => {
        const days = leaveDaysFor([
            leave({}),
            leave({ startDate: '2026-12-10', endDate: '2026-12-10', duration: 'HalfDayMorning' }),
        ], TYPES, 'u1', WEEK)
        expect(weekTarget(WEEK, days)).toEqual({ hours: 28, days: 4 })
    })

    it('ignores leave on the weekend', () => {
        const days = leaveDaysFor([leave({ startDate: '2026-12-12', endDate: '2026-12-13' })], TYPES, 'u1', WEEK)
        expect(weekTarget(WEEK, days)).toEqual({ hours: 40, days: 5 })
    })
})

describe('describeLeaveDay', () => {
    it('words a full and a half day', () => {
        expect(describeLeaveDay({ label: 'Annual Leave', halfDay: null })).toBe('On leave · Annual Leave')
        expect(describeLeaveDay({ label: 'Annual Leave', halfDay: 'AM' })).toBe('Half day (AM) · Annual Leave')
    })
})

describe('employeeWeekTarget', () => {
    it('spreads the configured weekly target over Mon–Fri and takes the leave out', () => {
        expect(weekDays('2026-12-07T00:00:00')).toEqual(WEEK)
        expect(employeeWeekTarget('2026-12-07T00:00:00', 'u1', [leave({})], TYPES, 40)).toEqual({ hours: 32, days: 4 })
        expect(employeeWeekTarget('2026-12-07', 'u1', [leave({})], TYPES, 37.5)).toEqual({ hours: 30, days: 4 })
        expect(employeeWeekTarget('2026-12-07', 'u2', [leave({})], TYPES, 40)).toEqual({ hours: 40, days: 5 })
    })

    it('crosses a month end', () => {
        expect(weekDays('2026-11-30')).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'])
    })
})
