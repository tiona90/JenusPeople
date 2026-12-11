import { describe, expect, it } from 'vitest'
import { canRecallTimesheet, thisWeekActionLabel, weekendLockedNote } from './timesheet-week'

describe('thisWeekActionLabel', () => {
    it('starts a week with no sheet', () => {
        expect(thisWeekActionLabel(null)).toBe('Start this week')
        expect(thisWeekActionLabel(undefined)).toBe('Start this week')
    })

    it('continues a week the employee can still edit, a rejected one included', () => {
        expect(thisWeekActionLabel('Draft')).toBe('Continue this week')
        expect(thisWeekActionLabel('Rejected')).toBe('Continue this week')
    })

    it('views a week that is with the approver or done', () => {
        expect(thisWeekActionLabel('Submitted')).toBe('View this week')
        expect(thisWeekActionLabel('Resubmitted')).toBe('View this week')
        expect(thisWeekActionLabel('Approved')).toBe('View this week')
    })
})

describe('canRecallTimesheet', () => {
    it('recalls a sheet still waiting for review', () => {
        expect(canRecallTimesheet({ status: 'Submitted' })).toBe(true)
        expect(canRecallTimesheet({ status: 'Resubmitted' })).toBe(true)
    })

    it('recalls a self-certified approval, not one somebody else gave', () => {
        expect(canRecallTimesheet({ status: 'Approved', selfCertified: true })).toBe(true)
        expect(canRecallTimesheet({ status: 'Approved', selfCertified: false })).toBe(false)
        expect(canRecallTimesheet({ status: 'Approved' })).toBe(false)
    })

    it('has nothing to recall on an open sheet or none', () => {
        expect(canRecallTimesheet({ status: 'Draft' })).toBe(false)
        expect(canRecallTimesheet({ status: 'Rejected' })).toBe(false)
        expect(canRecallTimesheet(undefined)).toBe(false)
    })
})

describe('weekendLockedNote', () => {
    it('tells an open week to log the weekend once it is done', () => {
        expect(weekendLockedNote(undefined)).toContain('once it is done')
        expect(weekendLockedNote('Draft')).toContain('once it is done')
    })

    it('points a submitted week at the recall', () => {
        expect(weekendLockedNote('Submitted')).toContain('recall the week')
    })
})
