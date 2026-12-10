import { describe, expect, it } from 'vitest'
import { describeChildBirth, latestChildDateOfBirth } from './child-birth'

describe('latestChildDateOfBirth', () => {
    it('is ten months ahead', () => {
        expect(latestChildDateOfBirth(new Date('2026-12-10T12:00:00Z'))).toBe('2027-10-10')
    })

    it('clamps a month-end day like DateOnly.AddMonths', () => {
        expect(latestChildDateOfBirth(new Date('2026-04-30T12:00:00Z'))).toBe('2027-02-28')
    })
})

describe('describeChildBirth', () => {
    it('gives the age for a child already born', () => {
        expect(describeChildBirth('2010-03-09', 16, '2026-12-10')).toBe('09 Mar 2010 · Age 16')
    })

    it('gives the due date for an expected child', () => {
        expect(describeChildBirth('2027-03-12', 0, '2026-12-10')).toBe('Due 12 Mar 2027')
    })
})
