/*
 * Helpers Approve Timesheets and Leave Management share, so the two review
 * queues read alike. The matching components are in components/ui/ReviewQueue.
 */

export const ROW_BTN = {
    fontSize: 12,
    fontWeight: 600,
    py: '4px',
    px: 1.5,
    minWidth: 'unset',
    textTransform: 'none',
    borderRadius: '6px',
} as const

/** "Today", "Yesterday", "3 days ago", then the date. Local calendar days. */
export function relativeDayLabel(iso: string, now: Date = new Date()) {
    const d = new Date(iso)
    const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
    const days = Math.round((startOf(now) - startOf(d)) / 86_400_000)
    if (days === 0) return 'Today'
    if (days === 1) return 'Yesterday'
    if (days > 1 && days < 7) return `${days} days ago`
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** The exact moment, for a hover title beside a relative label. */
export function exactDateTime(iso: string) {
    return new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
}

/**
 * Where a leave sits against today, in calendar days: ahead, under way, or over.
 * The dates are calendar dates, so they are read on their date part — never as
 * instants, which east of Greenwich puts local midnight on the previous day.
 */
export function leaveTiming(start: string, end: string, now: Date = new Date()): { text: string; tone?: 'info' | 'warning' } {
    const day = (iso: string) => {
        const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
        return new Date(y!, m! - 1, d!).getTime()
    }
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const toStart = Math.round((day(start) - today) / 86_400_000)
    const sinceEnd = Math.round((today - day(end)) / 86_400_000)
    if (toStart > 1) return { text: `Starts in ${toStart} days`, tone: toStart <= 7 ? 'warning' : undefined }
    if (toStart === 1) return { text: 'Starts tomorrow', tone: 'warning' }
    if (toStart === 0) return { text: 'Starts today', tone: 'warning' }
    if (sinceEnd <= 0) return { text: 'On leave now', tone: 'info' }
    if (sinceEnd === 1) return { text: 'Ended yesterday' }
    return { text: `Ended ${sinceEnd} days ago` }
}
