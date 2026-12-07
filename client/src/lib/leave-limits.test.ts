import { describe, expect, it } from 'vitest'
import { earliestStartDate, leaveYearBoundaryError, maxConsecutiveError, minServiceError, noticeError } from './leave-limits'
import type { LeaveType } from './types'

function type(overrides: Partial<LeaveType> = {}): LeaveType {
    return {
        id: 1,
        name: 'Annual Leave',
        minNoticeDays: 0,
        maxConsecutiveDays: 0,
        ...overrides,
    } as LeaveType
}

// A Monday, so the weekday arithmetic below reads plainly.
const today = new Date('2026-06-01T00:00:00')

describe('noticeError', () => {
    it('refuses a start date inside the notice period, naming the earliest one', () => {
        expect(noticeError(type({ minNoticeDays: 2 }), '2026-06-02', today)).toBe(
            'Annual Leave needs 2 days notice. The earliest you can start is Wednesday, 3 June 2026.',
        )
    })

    it('allows a start date exactly on the boundary', () => {
        expect(noticeError(type({ minNoticeDays: 2 }), '2026-06-03', today)).toBeNull()
    })

    it('allows anything when the type asks for no notice', () => {
        expect(noticeError(type({ minNoticeDays: 0 }), '2026-06-01', today)).toBeNull()
    })

    // Calendar days, matching NoticePeriodRule.cs: two days notice given on a
    // Friday reaches Sunday, so the Monday after is clear. Counting business days
    // would push the earliest start to Tuesday and disagree with the server.
    it('counts calendar days, so a weekend spends the notice', () => {
        const friday = new Date('2026-06-05T00:00:00')
        expect(noticeError(type({ minNoticeDays: 2 }), '2026-06-08', friday)).toBeNull()
    })

    // The fresh form, before a type or a date is chosen. Reading either as a
    // breach would disable submit on a form nobody has filled in yet.
    it('says nothing without a type or without a date', () => {
        expect(noticeError(undefined, '2026-06-02', today)).toBeNull()
        expect(noticeError(type({ minNoticeDays: 2 }), '', today)).toBeNull()
    })
})

// Mirrors MinimumServiceRule.cs: months of service measured from the employee's
// start date to today, not to the leave's start date, so the type is hidden until
// the months are served and then appears.
describe('minServiceError', () => {
    const today2 = new Date('2026-09-21T00:00:00')

    it('refuses an employee who has not served the months, naming the date they will have', () => {
        expect(minServiceError(type({ name: 'Unpaid Leave', minServiceMonths: 2 }), '2026-08-01', today2)).toBe(
            'Unpaid Leave is available after 2 months of service. You can request it from Thursday, 1 October 2026.',
        )
    })

    it('reads one month in the singular', () => {
        expect(minServiceError(type({ name: 'Unpaid Leave', minServiceMonths: 1 }), '2026-09-01', today2)).toBe(
            'Unpaid Leave is available after 1 month of service. You can request it from Thursday, 1 October 2026.',
        )
    })

    it('allows an employee exactly on the boundary', () => {
        expect(minServiceError(type({ minServiceMonths: 2 }), '2026-07-21', today2)).toBeNull()
    })

    it('allows anything when the type asks for no service', () => {
        expect(minServiceError(type({ minServiceMonths: 0 }), '2026-09-21', today2)).toBeNull()
    })

    // Nobody recorded it — a System Administrator, or an account predating the field. The same
    // reading the server gives a null gender: not "started today".
    it('passes an unrecorded start date', () => {
        expect(minServiceError(type({ minServiceMonths: 24 }), null, today2)).toBeNull()
        expect(minServiceError(type({ minServiceMonths: 24 }), undefined, today2)).toBeNull()
    })

    // A response from an API built before the column carries no minServiceMonths
    // at all; that has to read as "no minimum", not as a broken form.
    it('passes a type carrying no minimum at all', () => {
        expect(minServiceError(type({ minServiceMonths: undefined }), '2026-09-01', today2)).toBeNull()
    })

    it('says nothing without a type', () => {
        expect(minServiceError(undefined, '2026-09-01', today2)).toBeNull()
    })
})

describe('earliestStartDate', () => {
    it('is today when the type asks for no notice', () => {
        expect(earliestStartDate(type({ minNoticeDays: 0 }), today)).toBe('2026-06-01')
    })

    it('is the far end of the notice period otherwise', () => {
        expect(earliestStartDate(type({ minNoticeDays: 10 }), today)).toBe('2026-06-11')
    })

    it('is today when no type is chosen yet', () => {
        expect(earliestStartDate(undefined, today)).toBe('2026-06-01')
    })
})

describe('maxConsecutiveError', () => {
    it('refuses a request longer than the maximum', () => {
        expect(maxConsecutiveError(type({ maxConsecutiveDays: 17 }), 20)).toBe(
            'Annual Leave allows at most 17 working days per request. This one covers 20.',
        )
    })

    it('allows a request exactly at the maximum', () => {
        expect(maxConsecutiveError(type({ maxConsecutiveDays: 17 }), 17)).toBeNull()
    })

    // Zero is the setting the admin dialog labels "0 = no maximum".
    it('allows any length when the type sets no maximum', () => {
        expect(maxConsecutiveError(type({ maxConsecutiveDays: 0 }), 400)).toBeNull()
    })

    it('says nothing without a type', () => {
        expect(maxConsecutiveError(undefined, 400)).toBeNull()
    })
})

describe('leaveYearBoundaryError', () => {
    const on = { blockLeaveSpanningIntoNextYear: true, leaveYearStartMonth: 1 }

    it('allows an end date on the last day of the leave year', () => {
        expect(leaveYearBoundaryError(on, '2026-12-31', today)).toBeNull()
    })

    it('refuses an end date crossing the year end or in the next year', () => {
        const message =
            'Leave cannot end after 31 December 2026, the last day of the current leave year. '
            + 'Requests for the next leave year open on 30 November 2026.'
        expect(leaveYearBoundaryError(on, '2027-01-05', today)).toBe(message)
        expect(leaveYearBoundaryError(on, '2027-03-12', today)).toBe(message)
    })

    it('says nothing when the switch is off or the settings have not loaded', () => {
        expect(leaveYearBoundaryError({ ...on, blockLeaveSpanningIntoNextYear: false }, '2027-03-12', today)).toBeNull()
        expect(leaveYearBoundaryError(undefined, '2027-03-12', today)).toBeNull()
    })

    it('follows the configured start month', () => {
        const april = { blockLeaveSpanningIntoNextYear: true, leaveYearStartMonth: 4 }
        expect(leaveYearBoundaryError(april, '2027-03-31', today)).toBeNull()
        expect(leaveYearBoundaryError(april, '2027-04-01', today)).not.toBeNull()
    })

    it('opens next year from the booking window, up to the end of next year', () => {
        const lateNov = new Date('2026-11-30T00:00:00')
        expect(leaveYearBoundaryError(on, '2027-01-05', lateNov)).toBeNull()
        expect(leaveYearBoundaryError(on, '2027-12-31', lateNov)).toBeNull()
        expect(leaveYearBoundaryError(on, '2028-01-04', lateNov)).toBe(
            'Leave cannot end after 31 December 2027, the last day of the next leave year.')
        // The day before it opens is still closed.
        expect(leaveYearBoundaryError(on, '2027-01-05', new Date('2026-11-29T00:00:00'))).not.toBeNull()
    })

    it('stays closed until the year turns when the window is 0', () => {
        const zero = { ...on, nextYearBookingOpensDaysBeforeYearEnd: 0 }
        expect(leaveYearBoundaryError(zero, '2027-01-05', new Date('2026-12-20T00:00:00'))).toBe(
            'Leave cannot end after 31 December 2026, the last day of the current leave year. '
            + 'Requests for the next leave year cannot be filed yet.')
    })
})
