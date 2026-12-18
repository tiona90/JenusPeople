import type { Timesheet } from './types'

export interface ProjectHours { id: number; code: string; name: string; hours: number }

const PROJECT_PALETTE = ['primary.main', 'success.main', 'warning.main', '#8B5CF6', 'error.main', '#06B6D4', '#EC4899', '#84CC16']

export function projectColor(projectId: number) {
    return PROJECT_PALETTE[projectId % PROJECT_PALETTE.length]
}

/** Hours per project across the sheets whose week starts in `year`, biggest first. */
export function projectHoursForYear(timesheets: Timesheet[], year: number): ProjectHours[] {
    const map = new Map<number, { code: string; name: string; hours: number }>()
    for (const t of timesheets) {
        if (new Date(t.periodStart).getFullYear() !== year) continue
        for (const p of t.projectSummaries ?? []) {
            const cur = map.get(p.projectId)
            if (cur) cur.hours += Number(p.hours)
            else map.set(p.projectId, { code: p.code, name: p.name, hours: Number(p.hours) })
        }
    }
    return [...map.entries()]
        .map(([id, v]) => ({ id, ...v }))
        .sort((a, b) => b.hours - a.hours)
}
