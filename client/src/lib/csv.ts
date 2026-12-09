/**
 * A text cell for a CSV. Quoted when it holds a comma, quote or line break, and
 * prefixed with an apostrophe when it opens with a character a spreadsheet would
 * read as a formula — a value like "=HYPERLINK(...)" must arrive as text.
 */
export function csvText(value: string | null | undefined): string {
    let text = value ?? ''
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** Hands the browser a CSV file to save. The BOM makes Excel read it as UTF-8, so names with accents survive. */
export function downloadCsv(csv: string, fileName: string) {
    const blob = new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
}
