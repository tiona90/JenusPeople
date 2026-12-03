import { describe, expect, it } from 'vitest'
import { relativeDayLabel } from './review-queue'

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
