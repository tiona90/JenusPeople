import { describe, expect, it } from 'vitest'
import { leaveTiming, relativeDayLabel } from './review-queue'

describe('relativeDayLabel', () => {
    const now = new Date(2026, 11, 2, 15, 0)

    it('reads today, yesterday and recent days in words', () => {
        expect(relativeDayLabel(new Date(2026, 11, 2, 8, 0).toISOString(), now)).toBe('Today')
        expect(relativeDayLabel(new Date(2026, 11, 1, 23, 0).toISOString(), now)).toBe('Yesterday')
        expect(relativeDayLabel(new Date(2026, 10, 28, 9, 0).toISOString(), now)).toBe('4 days ago')
    })

    it('falls back to the date after a week', () => {
        expect(relativeDayLabel(new Date(2026, 10, 20, 9, 0).toISOString(), now)).toBe('20 Nov 2026')
    })
})

describe('leaveTiming', () => {
    const now = new Date(2026, 11, 3, 10, 0)

    it('reads a leave ahead, under way and over', () => {
        expect(leaveTiming('2026-12-20T00:00:00', '2026-12-22T00:00:00', now)).toEqual({ text: 'Starts in 17 days' })
        expect(leaveTiming('2026-12-08T00:00:00', '2026-12-09T00:00:00', now)).toEqual({ text: 'Starts in 5 days', tone: 'warning' })
        expect(leaveTiming('2026-12-04T00:00:00', '2026-12-04T00:00:00', now).text).toBe('Starts tomorrow')
        expect(leaveTiming('2026-12-01T00:00:00', '2026-12-05T00:00:00', now)).toEqual({ text: 'On leave now', tone: 'info' })
        expect(leaveTiming('2026-11-30T00:00:00', '2026-12-02T00:00:00', now).text).toBe('Ended yesterday')
        expect(leaveTiming('2026-10-05T00:00:00', '2026-10-07T00:00:00', now).text).toBe('Ended 57 days ago')
    })
})
