/*
 * The first working day after a leave, read the way the server reads the calendar:
 * the weekday preset from Organization › Working Week (Application/Settings/Support/
 * WorkingWeek.cs `IsConfiguredWorkingDay`) and the public holidays of the configured
 * country. Hard-coding Saturday and Sunday here made "Back at work" land on a holiday.
 */

const DAY_TOKENS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

export interface WorkingWeekInput {
    workingDays?: string | null
    workingDaysCustom?: string | null
}

export function isConfiguredWorkingDay(week: WorkingWeekInput | undefined, dow: number): boolean {
    if (week?.workingDays === 'custom') {
        const tokens = (week.workingDaysCustom ?? '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean)
        return tokens.includes(DAY_TOKENS[dow])
    }
    switch (week?.workingDays) {
        case 'mon-sat': return dow !== 0
        case 'sun-fri': return dow !== 6
        default: return dow !== 0 && dow !== 6
    }
}

function localIso(d: Date): string {
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${d.getFullYear()}-${m}-${day}`
}

/** The next date after `iso` that is a configured working day and not a public holiday. */
export function nextWorkingDate(iso: string, week?: WorkingWeekInput, holidays?: ReadonlySet<string>): Date {
    const d = new Date(iso)
    d.setHours(0, 0, 0, 0)
    d.setDate(d.getDate() + 1)
    // A week with no working day at all would never end; give up after a year.
    for (let i = 0; i < 366; i++) {
        if (isConfiguredWorkingDay(week, d.getDay()) && !holidays?.has(localIso(d))) break
        d.setDate(d.getDate() + 1)
    }
    return d
}
