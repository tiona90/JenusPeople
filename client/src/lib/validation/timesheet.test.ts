import { describe, expect, it } from 'vitest'
import { NOTES_MAX_LENGTH, NOTES_TOO_LONG_MESSAGE, validateTimesheetTask } from './timesheet'

describe('validateTimesheetTask notes length', () => {
    const base = { projectId: '10', hours: '1' }

    it('accepts a note of exactly the column length', () => {
        expect(validateTimesheetTask({ ...base, notes: 'x'.repeat(NOTES_MAX_LENGTH) })).toEqual({})
    })

    it('refuses a note over the column length, as the server does', () => {
        expect(validateTimesheetTask({ ...base, notes: 'x'.repeat(NOTES_MAX_LENGTH + 1) }).notes).toBe(NOTES_TOO_LONG_MESSAGE)
    })

    it('counts the trimmed note, since that is what is sent', () => {
        expect(validateTimesheetTask({ ...base, notes: `  ${'x'.repeat(NOTES_MAX_LENGTH)}  ` })).toEqual({})
    })
})
