import { z } from 'zod'

export const HOURS_MESSAGE = 'Hours must be more than 0 and at most 24, with up to two decimals.'

/** Mirrors TimesheetEntry.NotesMaxLength / TimesheetEntryValidator.NotesMaxLength (room for 1,000+ words). */
export const NOTES_MAX_LENGTH = 10000
export const NOTES_TOO_LONG_MESSAGE = 'Description / notes can be at most 10,000 characters.'

/**
 * Hours an entry may log: above 0, at most 24, and no more than two decimals
 * (0.15, 0.3, 0.75) — mirrors TimesheetEntryValidator, whose column is decimal(4,2).
 */
export function isValidEntryHours(h: number): boolean {
    return Number.isFinite(h) && h > 0 && h <= 24 && Math.abs(Math.round(h * 100) - h * 100) < 1e-6
}

/**
 * Per-entry rules, mirroring the server-side
 * TimesheetEntryValidator (see {@link isValidEntryHours}) plus the form's own pairing
 * rule (a row must have BOTH a project and hours, or neither).
 *
 * A completely empty row (no project, no hours) is valid — it's simply ignored
 * on save — so only half-filled or out-of-range rows produce errors.
 */
export const timesheetTaskSchema = z
    .object({
        projectId: z.string(),
        hours: z.string(),
        notes: z.string(),
    })
    .superRefine((t, ctx) => {
        const hasProject = t.projectId.trim() !== ''
        const hasHours = t.hours.trim() !== ''

        if (hasProject && !hasHours) {
            ctx.addIssue({ code: 'custom', path: ['hours'], message: 'Enter hours for this entry.' })
        }
        if (!hasProject && hasHours) {
            ctx.addIssue({ code: 'custom', path: ['projectId'], message: 'Select a project for this entry.' })
        }
        if (hasHours && !isValidEntryHours(Number(t.hours))) {
            ctx.addIssue({ code: 'custom', path: ['hours'], message: HOURS_MESSAGE })
        }
        if (hasProject && !t.notes.trim()) {
            ctx.addIssue({ code: 'custom', path: ['notes'], message: 'Description / notes is required.' })
        }
        if (t.notes.trim().length > NOTES_MAX_LENGTH) {
            ctx.addIssue({ code: 'custom', path: ['notes'], message: NOTES_TOO_LONG_MESSAGE })
        }
    })

export interface TimesheetTaskFieldErrors {
    projectId?: string
    hours?: string
    notes?: string
}

/** Runs {@link timesheetTaskSchema} and flattens issues to per-field messages. */
export function validateTimesheetTask(task: { projectId: string; hours: string; notes: string }): TimesheetTaskFieldErrors {
    const result = timesheetTaskSchema.safeParse({ projectId: task.projectId, hours: task.hours, notes: task.notes })
    if (result.success) return {}
    const errors: TimesheetTaskFieldErrors = {}
    for (const issue of result.error.issues) {
        const field = issue.path[0]
        if (field === 'projectId' && !errors.projectId) errors.projectId = issue.message
        if (field === 'hours' && !errors.hours) errors.hours = issue.message
        if (field === 'notes' && !errors.notes) errors.notes = issue.message
    }
    return errors
}
