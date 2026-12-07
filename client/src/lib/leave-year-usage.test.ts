import { describe, expect, it } from 'vitest'
import {
    currentLeaveYear, holidayYearsNeeded, leavesInLeaveYear, localIsoDate,
} from './leave-year-usage'

/** The API sends dates as `2026-12-28T00:00:00`; the helpers compare the first ten characters. */
const leave = (startDate: string, endDate: string, totalDays: number) => ({
    startDate: `${startDate}T00:00:00`, endDate: `${endDate}T00:00:00`, totalDays,
})

describe('currentLeaveYear', () => {
    it('is the calendar year when leave years start in January', () => {
        expect(currentLeaveYear('2027-01-01', 1)).toEqual({ key: 2027, start: '2027-01-01', end: '2027-12-31' })
        expect(currentLeaveYear('2026-12-31', 1)).toEqual({ key: 2026, start: '2026-01-01', end: '2026-12-31' })
    })

    it('follows the start month, not the calendar year', () => {
        // 1 January 2027 is still the April 2026 – March 2027 leave year.
        expect(currentLeaveYear('2027-01-01', 4)).toEqual({ key: 2026, start: '2026-04-01', end: '2027-03-31' })
        expect(currentLeaveYear('2027-04-01', 4)).toEqual({ key: 2027, start: '2027-04-01', end: '2028-03-31' })
    })
})

describe('localIsoDate', () => {
    it('reads the local calendar date, whatever the time of day', () => {
        expect(localIsoDate(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31')
        expect(localIsoDate(new Date(2027, 0, 1, 0, 1))).toBe('2027-01-01')
    })
})

describe('leavesInLeaveYear', () => {
    const y2027 = currentLeaveYear('2027-01-15', 1)
    const y2026 = currentLeaveYear('2026-12-07', 1)

    it('keeps a leave wholly inside the year at the server’s own figure', () => {
        const inside = leave('2027-02-01', '2027-02-05', 5)
        expect(leavesInLeaveYear([inside], y2027)).toEqual([inside])
    })

    it('drops a leave outside the year', () => {
        expect(leavesInLeaveYear([leave('2026-10-05', '2026-10-21', 13)], y2027)).toEqual([])
    })

    it('counts only the days inside the year for a leave across the year end', () => {
        // Mon 28 Dec 2026 – Fri 8 Jan 2027: 4 working days in 2026 (28–31 Dec) and 5 in
        // 2027 (4–8 Jan; 1 Jan is a public holiday), 9 in all — what the server stored.
        const across = leave('2026-12-28', '2027-01-08', 9)
        const holidays = new Set(['2027-01-01'])

        const in2026 = leavesInLeaveYear([across], y2026, holidays)
        const in2027 = leavesInLeaveYear([across], y2027, holidays)

        expect(in2026.map((l) => l.totalDays)).toEqual([4])
        expect(in2027.map((l) => l.totalDays)).toEqual([5])
        // Together they are the server's figure for the whole leave: nothing counted twice.
        expect(in2026[0].totalDays + in2027[0].totalDays).toBe(across.totalDays)
    })

    it('does not touch the leave it was given', () => {
        const across = leave('2026-12-28', '2027-01-08', 9)
        leavesInLeaveYear([across], y2027)
        expect(across.totalDays).toBe(9)
    })

    it('with no holidays loaded counts weekdays, which errs high rather than low', () => {
        const across = leave('2026-12-28', '2027-01-08', 9)
        // 1 and 4–8 January.
        expect(leavesInLeaveYear([across], y2027).map((l) => l.totalDays)).toEqual([6])
    })

    it('uses the leave year, so an April year keeps a December-to-January leave whole', () => {
        const aprilYear = currentLeaveYear('2027-01-15', 4)
        const across = leave('2026-12-28', '2027-01-08', 9)
        expect(leavesInLeaveYear([across], aprilYear)).toEqual([across])
    })

    it('ignores the time part of the dates', () => {
        const edge = leave('2027-12-31', '2027-12-31', 1)
        expect(leavesInLeaveYear([edge], y2027)).toEqual([edge])
    })
})

describe('holidayYearsNeeded', () => {
    const y2027 = currentLeaveYear('2027-01-15', 1)

    it('asks for nothing when no leave crosses the boundary', () => {
        expect(holidayYearsNeeded([leave('2027-02-01', '2027-02-05', 5), leave('2026-10-05', '2026-10-21', 13)], y2027)).toEqual([])
    })

    it('asks only for the years of the part inside the leave year', () => {
        expect(holidayYearsNeeded([leave('2026-12-28', '2027-01-08', 8)], y2027)).toEqual([2027])
    })

    it('asks for both calendar years when the leave year spans two', () => {
        const april = currentLeaveYear('2027-01-15', 4)
        expect(holidayYearsNeeded([leave('2026-03-25', '2026-04-10', 12)], april)).toEqual([2026])
        expect(holidayYearsNeeded([leave('2027-03-25', '2027-04-10', 12)], april)).toEqual([2027])
    })
})
