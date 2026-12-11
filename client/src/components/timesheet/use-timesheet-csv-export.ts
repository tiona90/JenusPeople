import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
    getDepartments,
    getProjectActivityTypes,
    getProjectComponents,
    getProjects,
    getProjectTypes,
    getTimesheet,
    getWorkTasks,
} from '../../lib/api'
import type { Timesheet } from '../../lib/types/timesheet'
import type { TimesheetEntry } from '../../lib/types/timesheet-entry'
import { buildTimesheetsCsv } from './timesheet-csv'

/**
 * The timesheet CSV download shared by All Timesheets (HR) and Team Timesheets
 * (Manager): one row per entry of the sheets handed in, which is whatever the page's
 * filters show. Every read is already scoped server-side to the caller's reach, so the
 * two pages differ only in which sheets they pass.
 */
export function useTimesheetCsvExport() {
    const queryClient = useQueryClient()
    const [exporting, setExporting] = useState(false)

    const exportCsv = async (sheets: Timesheet[]) => {
        if (sheets.length === 0) return
        setExporting(true)
        try {
            // The catalogues are read only to name things; a cached copy is good enough.
            const [departments, projects, projectTypes, components, activityTypes] = await Promise.all([
                queryClient.ensureQueryData({ queryKey: ['departments'], queryFn: getDepartments }),
                queryClient.ensureQueryData({ queryKey: ['projects'], queryFn: getProjects }),
                queryClient.ensureQueryData({ queryKey: ['projectTypes'], queryFn: getProjectTypes }),
                queryClient.ensureQueryData({ queryKey: ['projectComponents'], queryFn: getProjectComponents }),
                queryClient.ensureQueryData({ queryKey: ['projectActivityTypes'], queryFn: getProjectActivityTypes }),
            ])
            const deptById = new Map(departments.map((d) => [d.id, d.name]))
            const projectById = new Map(projects.map((p) => [p.id, p]))
            const typeById = new Map(projectTypes.map((t) => [t.id, t]))
            const componentById = new Map(components.map((c) => [c.id, c]))
            const activityById = new Map(activityTypes.map((a) => [a.id, a]))

            /* The approved-project columns. HR and Managers read every task in their
               departments; a System Administrator is refused the task list, so their
               export leaves them blank rather than failing. */
            const tasks = await queryClient
                .fetchQuery({ queryKey: ['work-tasks'], queryFn: getWorkTasks })
                .catch(() => [])
            const taskById = new Map(tasks.map((task) => [task.id, task]))

            const details = await Promise.all(
                sheets.map((t) =>
                    queryClient.fetchQuery({
                        queryKey: ['timesheet', t.id],
                        queryFn: () => getTimesheet(t.id),
                    })
                )
            )

            const sources = sheets.map((t, i) => ({
                timesheet: t,
                entries: (details[i]?.entries as TimesheetEntry[] | undefined) ?? [],
                // A sheet filed by someone with no department — a System Administrator — carries none.
                departmentName: (t.departmentId === null ? undefined : deptById.get(t.departmentId)) ?? '',
            }))

            const csv = buildTimesheetsCsv(sources, projectById, typeById, componentById, activityById, taskById)

            const blob = new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8;' })
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            const today = new Date().toISOString().split('T')[0]
            a.href = url
            a.download = `timesheets-${today}.csv`
            document.body.appendChild(a)
            a.click()
            document.body.removeChild(a)
            URL.revokeObjectURL(url)
        } finally {
            setExporting(false)
        }
    }

    return { exporting, exportCsv }
}
