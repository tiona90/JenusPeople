/**
 * How far ahead a child's date of birth may be — the client's copy of
 * `UpsertChildRequestValidator.MaxMonthsAhead`. An expected child is declared
 * with the due date, so maternity and paternity leave can be filed before the
 * birth; the server reads a future birth as age 0, eligible. Keep the two in step.
 */
export const CHILD_DUE_DATE_MAX_MONTHS_AHEAD = 10

const formatDate = (iso: string) =>
    new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })

/**
 * The latest date the child's date-of-birth picker offers, as `YYYY-MM-DD`.
 * Clamps the day the way .NET's `DateOnly.AddMonths` does (31 Jan + 1 month is
 * 28 Feb), so the picker never offers a date the server refuses.
 */
export function latestChildDateOfBirth(today: Date = new Date()): string {
    const year = today.getUTCFullYear()
    const monthIndex = today.getUTCMonth() + CHILD_DUE_DATE_MAX_MONTHS_AHEAD
    const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
    const day = Math.min(today.getUTCDate(), lastDay)
    return new Date(Date.UTC(year, monthIndex, day)).toISOString().slice(0, 10)
}

/** "09 Mar 2010 · Age 16", or "Due 12 Mar 2027" for a child not yet born. */
export function describeChildBirth(dateOfBirth: string, ageYears: number, today: string): string {
    const dateOnly = dateOfBirth.slice(0, 10)
    return dateOnly > today
        ? `Due ${formatDate(dateOnly)}`
        : `${formatDate(dateOnly)} · Age ${ageYears}`
}
