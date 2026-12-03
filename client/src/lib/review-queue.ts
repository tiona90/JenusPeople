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
