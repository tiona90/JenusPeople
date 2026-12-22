import type { DashboardView } from './mobx/uiStore'

const TEAM_PAGES = ['/leave-management', '/team-attendance', '/timesheets-management', '/approved-projects', '/assistant']
const OWN_PAGES = ['/my-leave', '/apply-leave', '/attendance', '/timesheets', '/new-timesheet']

const under = (path: string, prefixes: string[]) =>
    prefixes.some((p) => path === p || path.startsWith(`${p}/`))

/**
 * Which half of a Manager's world a page belongs to. A page of one half keeps that
 * half showing in the topbar switch and the menu, whatever the switch last said;
 * anywhere else (the dashboard) the switch decides.
 */
export function managerViewForPath(path: string, chosen: DashboardView): DashboardView {
    if (under(path, TEAM_PAGES)) return 'team'
    if (under(path, OWN_PAGES)) return 'mine'
    return chosen
}
