import { describe, expect, it } from 'vitest'
import { buildYearActivity, daysLabel, type ActivityLeave } from './leave-activity'

const leave = (over: Partial<ActivityLeave>): ActivityLeave => ({
    startDate: '2026-09-07', endDate: '2026-09-09', approved: true, typeKey: 'annual', ...over,
})

describe('buildYearActivity', () => {
    it('counts weekdays only', () => {
        const m = buildYearActivity([leave({ startDate: '2026-09-04', endDate: '2026-09-08' })], 2026)
        expect(m[8].approved).toBe(3) // Fri, Mon, Tue
    })

    it('leaves public holidays out', () => {
        const m = buildYearActivity([leave({})], 2026, new Set(['2026-09-08']))
        expect(m[8].approved).toBe(2)
    })

    it('charges a half day as 0.5', () => {
        const m = buildYearActivity(
            [leave({ startDate: '2026-12-17', endDate: '2026-12-17', duration: 'HalfDayMorning' })], 2026)
        expect(m[11].approved).toBe(0.5)
    })

    it('charges a half day on a holiday nothing', () => {
        const m = buildYearActivity(
            [leave({ startDate: '2026-12-17', endDate: '2026-12-17', duration: 'HalfDayMorning' })],
            2026, new Set(['2026-12-17']))
        expect(m[11].total).toBe(0)
    })

    it('keeps approved and pending apart and picks the dominant type', () => {
        const m = buildYearActivity([
            leave({}),
            leave({ startDate: '2026-09-14', endDate: '2026-09-14', approved: false, typeKey: 'sick' }),
        ], 2026)
        expect(m[8]).toMatchObject({ approved: 3, pending: 1, total: 4, dominant: 'annual' })
    })

    it('splits a leave over the year end and ignores the other year', () => {
        const l = leave({ startDate: '2026-12-30', endDate: '2027-01-05' })
        expect(buildYearActivity([l], 2026)[11].approved).toBe(2) // Wed, Thu
        expect(buildYearActivity([l], 2027)[0].approved).toBe(3) // Fri 1 Jan, Mon, Tue... through Tue 5
    })
})

describe('daysLabel', () => {
    it('pluralises', () => {
        expect(daysLabel(1)).toBe('1 day')
        expect(daysLabel(0.5)).toBe('0.5 day')
        expect(daysLabel(2.5)).toBe('2.5 days')
    })
})
