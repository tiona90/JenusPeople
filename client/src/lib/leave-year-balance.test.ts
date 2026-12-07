import { describe, expect, it } from 'vitest'
import { leaveYearBoundsOf, pooledBalancesByLeaveYear, tightestLeaveYear } from './leave-year-balance'

const none = new Set<string>()
// This year (2026) has 13.5 left of 23; next year is a fresh 23.
const entitlementFor = (key: number) => (key === 2026 ? 23 : 23)
const approved2026 = [{ startDate: '2026-10-05', endDate: '2026-10-07', totalDays: 9.5 }]

describe('pooledBalancesByLeaveYear', () => {
    it('measures a request wholly in next year against next year, not what is left of this one', () => {
        // Mon 15 Feb – Thu 25 Feb 2027: nine working days.
        const rows = pooledBalancesByLeaveYear({
            startDate: '2027-02-15', endDate: '2027-02-25', halfDay: false,
            leaveYearStartMonth: 1, holidays: none, approved: approved2026, entitlementFor,
        })
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({ yearKey: 2027, entitlement: 23, used: 0, requested: 9, after: 14 })
    })

    it('splits a request across the year end and charges each part to its own year', () => {
        // Thu 31 Dec 2026 · Fri 1 Jan 2027 (holiday) · weekend · Mon 4 Jan.
        const rows = pooledBalancesByLeaveYear({
            startDate: '2026-12-31', endDate: '2027-01-04', halfDay: false,
            leaveYearStartMonth: 1, holidays: new Set(['2027-01-01']), approved: approved2026, entitlementFor,
        })
        expect(rows.map((r) => [r.yearKey, r.requested, r.after])).toEqual([[2026, 1, 12.5], [2027, 1, 22]])
        expect(tightestLeaveYear(rows)?.yearKey).toBe(2026)
    })

    it('counts approved leave by leave year, clipping one that straddles the boundary', () => {
        const rows = pooledBalancesByLeaveYear({
            startDate: '2027-03-01', endDate: '2027-03-01', halfDay: false,
            leaveYearStartMonth: 1, holidays: none, entitlementFor,
            // Wed 30 Dec 2026 – Tue 5 Jan 2027: Fri 1, Mon 4 and Tue 5 fall in 2027.
            approved: [{ startDate: '2026-12-30', endDate: '2027-01-05', totalDays: 5 }],
        })
        expect(rows[0]).toMatchObject({ yearKey: 2027, used: 3, requested: 1, after: 19 })
    })

    it('follows a leave year that does not start in January', () => {
        expect(leaveYearBoundsOf(2026, 4)).toEqual({ start: '2026-04-01', end: '2027-03-31' })
        const rows = pooledBalancesByLeaveYear({
            startDate: '2027-03-31', endDate: '2027-04-01', halfDay: false,
            leaveYearStartMonth: 4, holidays: none, approved: [], entitlementFor,
        })
        expect(rows.map((r) => r.yearKey)).toEqual([2026, 2027])
    })

    it('charges a half day 0.5', () => {
        const rows = pooledBalancesByLeaveYear({
            startDate: '2027-02-15', endDate: '2027-02-15', halfDay: true,
            leaveYearStartMonth: 1, holidays: none, approved: [], entitlementFor,
        })
        expect(rows[0].requested).toBe(0.5)
    })
})
