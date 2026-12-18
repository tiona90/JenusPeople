/**
 * Formats an audit timestamp ("5 Mar 2026, 10:00") in the viewer's zone. The API sends
 * UTC instants without a zone suffix, so one is added before parsing — otherwise the
 * browser would read them as local time.
 */
export function formatStamp(iso: string): string {
    const d = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(iso) ? iso : `${iso}Z`)
    return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** "5 Mar 2026, 10:00 · Sam Admin", "5 Mar 2026, 10:00" when the author is unknown, or `empty`. */
export function formatStampBy(at?: string | null, by?: string | null, empty = '—'): string {
    return at ? `${formatStamp(at)}${by ? ` · ${by}` : ''}` : empty
}
