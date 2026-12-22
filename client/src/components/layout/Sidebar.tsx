import { useEffect, useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useLocation } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { observer } from 'mobx-react-lite'
import AutoAwesomeRoundedIcon from '@mui/icons-material/AutoAwesomeRounded'
import AccessTimeRoundedIcon from '@mui/icons-material/AccessTimeRounded'
import AccessAlarmRoundedIcon from '@mui/icons-material/AccessAlarmRounded'
import AccountTreeRoundedIcon from '@mui/icons-material/AccountTreeRounded'
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded'
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded'
import DashboardRoundedIcon from '@mui/icons-material/DashboardRounded'
import EditRoundedIcon from '@mui/icons-material/EditRounded'
import GroupRoundedIcon from '@mui/icons-material/GroupRounded'
import VisibilityRoundedIcon from '@mui/icons-material/VisibilityRounded'
import FolderRoundedIcon from '@mui/icons-material/FolderRounded'
import LabelRoundedIcon from '@mui/icons-material/LabelRounded'
import ExtensionRoundedIcon from '@mui/icons-material/ExtensionRounded'
import CategoryRoundedIcon from '@mui/icons-material/CategoryRounded'
import StyleRoundedIcon from '@mui/icons-material/StyleRounded'
import BugReportRoundedIcon from '@mui/icons-material/BugReportRounded'
import EventRoundedIcon from '@mui/icons-material/EventRounded'
import FactCheckRoundedIcon from '@mui/icons-material/FactCheckRounded'
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded'
import NotificationsActiveRoundedIcon from '@mui/icons-material/NotificationsActiveRounded'
import LogoutRoundedIcon from '@mui/icons-material/LogoutRounded'
import PeopleRoundedIcon from '@mui/icons-material/PeopleRounded'
import UploadRoundedIcon from '@mui/icons-material/UploadRounded'
import Alert from '@mui/material/Alert'
import Avatar from '@mui/material/Avatar'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import Divider from '@mui/material/Divider'
import Drawer from '@mui/material/Drawer'
import ListItemIcon from '@mui/material/ListItemIcon'
import ListItemText from '@mui/material/ListItemText'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import { ThemeProvider } from '@mui/material/styles'
import { buildTheme } from '../../lib/theme'
import { isAdministrator, isSystemAdministrator } from '../../lib/roles'
import { AppDialog, AppDialogTitle, AppDialogContent, AppDialogActions, cancelBtnSx, saveBtnSx } from '../ui'
import ChildrenSection from './ChildrenSection'
import { updateProfile, uploadProfileImage } from '../../lib/api'
import { resolveFileUrl } from '../../lib/api/file-url'
import { getApiErrorMessage } from '../../lib/api/error-utils'
import { useStore } from '../../lib/mobx'
import { managerViewForPath } from '../../lib/manager-view'
import {
    EMAIL_INVALID_MESSAGE, PHONE_INVALID_MESSAGE, PHONE_MAX_LENGTH,
    PHONE_PATTERN, PHONE_TOO_LONG_MESSAGE, dateOfBirthError, latestAllowedDateOfBirth,
} from '../../lib/validation/person'

const profileSchema = z.object({
    displayName: z.string().trim().min(1, 'Display name is required.'),
    email: z.string().trim().min(1, 'Email is required.').email(EMAIL_INVALID_MESSAGE),
    // These rules live in lib/validation/person so the admin's Add/Edit User
    // dialogs enforce the same ones — they used to enforce nothing.
    phoneNumber: z.string().trim().max(PHONE_MAX_LENGTH, PHONE_TOO_LONG_MESSAGE)
        .regex(PHONE_PATTERN, PHONE_INVALID_MESSAGE).optional(),
    // "In the past" is no longer enough on its own: the minimum age subsumes it,
    // and dateOfBirthError reports whichever of the two the value breaks.
    dateOfBirth: z.string().optional() // "yyyy-MM-dd" from the date input, or ''
        .superRefine((v, ctx) => {
            const message = dateOfBirthError(v ?? '')
            if (message) ctx.addIssue({ code: 'custom', message })
        }),
    // Asked for only when the email changes — see onEditSubmit.
    currentPassword: z.string().optional(),
})

/** Mirrors AccountController.EmailChangeNeedsPasswordMessage. */
const EMAIL_CHANGE_NEEDS_PASSWORD = 'Enter your current password to change your email.'
type ProfileFormValues = z.infer<typeof profileSchema>

type NavSection = { kind: 'section'; label: string; sub?: boolean }
type NavItem = {
    kind: 'item'
    label: string
    icon: React.ReactNode
    onClick: () => void
    active: boolean
    indent?: boolean
}
type NavEntry = NavSection | NavItem

const Sidebar = observer(function Sidebar() {
    const { uiStore, authStore } = useStore()
    const queryClient = useQueryClient()
    const location = useLocation()

    // The sidebar can render dark while the body + topbar stay light (System
    // mode). Memoize so the nested theme only rebuilds when sidebarMode flips.
    const sidebarTheme = useMemo(() => buildTheme(uiStore.sidebarMode), [uiStore.sidebarMode])

    const isAdminUser = isAdministrator(authStore.user?.roles)
    // The hand on the configuration, as opposed to the reach: an HR Administrator has the
    // latter (Leave & Time, company-wide) and none of the former (People, Configuration, System).
    const isSystemAdminUser = isSystemAdministrator(authStore.user?.roles)
    const isManagerUser = authStore.user?.roles?.includes('Manager') ?? false
    const shouldShowDepartment = !isAdminUser
    /* Same reasoning one step further down the dialog: the children question and
       the list behind it exist to decide who is offered Maternity and Paternity
       Leave. A System Administrator is offered neither — the role's navigation below carries no
       "Request Leave" and no "My Leave" — so on their own profile the block asked
       about their family and then fed nothing. They still maintain *employees'*
       children on Users → Edit User → Profile, which is a different surface. */
    const shouldShowChildren = !isAdminUser

    const displayName = authStore.user?.displayName ?? authStore.user?.userName ?? 'User'
    const initials = displayName
        .split(' ')
        .filter(Boolean)
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase() ?? '')
        .join('')
    const roleLabel = isSystemAdminUser
        ? 'Administrator'
        : isAdminUser
            ? 'HR Administrator'
        : isManagerUser
            ? `Manager · ${authStore.user?.departmentName ?? ''}`
            : `Employee · ${authStore.user?.departmentName ?? ''}`

    // Profile menu
    const [profileAnchorEl, setProfileAnchorEl] = useState<null | HTMLElement>(null)

    // Edit profile dialog
    const [isEditOpen, setIsEditOpen] = useState(false)
    // Not part of the react-hook-form schema: it's a checkbox seeded from and
    // saved back to authStore.user, alongside the text fields but not driven by them.
    const [hasChildren, setHasChildren] = useState<boolean | null>(null)
    const { register, handleSubmit, reset, watch, setError, formState: { errors } } = useForm<ProfileFormValues>({
        resolver: zodResolver(profileSchema),
        defaultValues: { displayName: '', email: '', phoneNumber: '', dateOfBirth: '', currentPassword: '' },
    })
    // A changed email is a takeover step, so the server wants the current
    // password with it; the field appears only then.
    const emailChanged = (watch('email') ?? '').trim().toLowerCase() !== (authStore.user?.email ?? '').trim().toLowerCase()

    const uploadImageMutation = useMutation({
        mutationFn: (file: File) => uploadProfileImage(file),
        onSuccess: (result) => authStore.setUserImageUrl(result.imageUrl),
    })

    const updateProfileMutation = useMutation({
        mutationFn: updateProfile,
        onSuccess: async (result) => {
            authStore.setUserProfile({
                displayName: result.displayName,
                email: result.email,
                phoneNumber: result.phoneNumber,
                dateOfBirth: result.dateOfBirth,
                departmentId: result.departmentId,
                departmentName: result.departmentName,
                hasChildren: result.hasChildren,
            })
            await queryClient.invalidateQueries({ queryKey: ['employeeProfiles'] })
            setIsEditOpen(false)
        },
    })

    const handleEditClick = () => {
        reset({
            displayName: authStore.user?.displayName ?? '',
            email: authStore.user?.email ?? '',
            phoneNumber: authStore.user?.phoneNumber ?? '',
            dateOfBirth: authStore.user?.dateOfBirth ?? '',
            currentPassword: '',
        })
        setHasChildren(authStore.user?.hasChildren ?? null)
        updateProfileMutation.reset()
        setIsEditOpen(true)
        setProfileAnchorEl(null)
    }

    // Re-sync defaults when the user object updates while the dialog is open.
    useEffect(() => {
        if (!isEditOpen) return
        reset({
            displayName: authStore.user?.displayName ?? '',
            email: authStore.user?.email ?? '',
            phoneNumber: authStore.user?.phoneNumber ?? '',
            dateOfBirth: authStore.user?.dateOfBirth ?? '',
            currentPassword: '',
        })
        setHasChildren(authStore.user?.hasChildren ?? null)
        // We intentionally re-init only when the dialog opens — reset is stable.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isEditOpen])

    const onEditSubmit = handleSubmit(async (values) => {
        if (emailChanged && !values.currentPassword) {
            setError('currentPassword', { message: EMAIL_CHANGE_NEEDS_PASSWORD })
            return
        }
        await updateProfileMutation.mutateAsync({
            displayName: values.displayName.trim(),
            email: values.email.trim(),
            phoneNumber: values.phoneNumber?.trim() || null,
            dateOfBirth: values.dateOfBirth || null,
            hasChildren,
            currentPassword: emailChanged ? values.currentPassword : null,
        })
    })

    const handleImageSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0]
        if (!file) return
        await uploadImageMutation.mutateAsync(file)
        e.target.value = ''
    }

    const handleSignOut = async () => {
        setProfileAnchorEl(null)
        await authStore.signOut()
        uiStore.resetAfterSignOut()
    }

    // Role-based nav entries. Active-state is derived from the current URL.
    const path = location.pathname
    const onPage = (...routes: string[]) => routes.some((r) => path === r || path.startsWith(`${r}/`))
    const onAdminSection = (...sections: string[]) =>
        sections.some((s) => path === `/admin/${s}` || path.startsWith(`/admin/${s}/`))

    // The Tasks page, labelled Approved Projects: Managers and HR Administrators hand
    // tasks out, so it sits with their team pages. An Employee has no such page — they
    // log time against their tasks from the timesheet editor's Task column.
    // Marks where the manager's own pages end and their team's begin; never rendered.
    const MANAGER_TEAM_MARK: NavEntry = { kind: 'section', label: '' }
    const approvedProjectsEntry: NavEntry = { kind: 'item', label: 'Approved Projects', icon: <TaskAltRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToTasks(), active: onPage('/approved-projects') }

    let navEntries: NavEntry[]
    if (isAdminUser) {
        navEntries = [
            { kind: 'section', label: 'Overview' },
            { kind: 'item', label: 'Dashboard', icon: <DashboardRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToDashboard(), active: onPage('/dashboard') },
            // One flat "Administration" list put eight unrelated pages in a row, four of
            // them opening with the same word. Split it by what each page administers,
            // which also lets the project pages drop the prefix their own header carries.
            // People, Configuration and System are system administration — the System
            // Administrator's alone. An HR Administrator gets Overview and Leave & Time
            // instead; the /admin/* routes are gated the same way in App.tsx, so this
            // hides nothing that would open anyway.
            ...(isSystemAdminUser ? [
                { kind: 'section', label: 'People' } as NavEntry,
                // Not the Apartment icon: "Attendance" below already reads as that.
                { kind: 'item', label: 'Departments', icon: <AccountTreeRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToAdminSection('departments'), active: onAdminSection('departments') } as NavEntry,
                { kind: 'item', label: 'Users', icon: <PeopleRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToAdminSection('users'), active: onAdminSection('users') } as NavEntry,
            ] : []),
            // Leave & Time is the HR Administrator's. The System Administrator configures the
            // workspace and neither files nor decides leave, so the section is not theirs —
            // and App.tsx gates the routes behind it the same way.
            ...(!isSystemAdminUser ? [
                { kind: 'section', label: 'Leave & Time' } as NavEntry,
                { kind: 'item', label: 'Assistant', icon: <AutoAwesomeRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToAssistant(), active: onPage('/assistant') } as NavEntry,
                { kind: 'item', label: 'Leave Management', icon: <CalendarMonthRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToTeamLeave(), active: onPage('/leave-management') } as NavEntry,
                { kind: 'item', label: 'Attendance', icon: <ApartmentRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToCompanyAttendance(), active: onPage('/attendance-management') } as NavEntry,
                { kind: 'item', label: 'Approve Timesheets', icon: <AccessTimeRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToTeamTimesheets(), active: onPage('/timesheets-management') } as NavEntry,
                approvedProjectsEntry,
            ] : []),
            ...(isSystemAdminUser ? [
                { kind: 'section', label: 'Configuration' } as NavEntry,
                { kind: 'section', label: 'Project Setting', sub: true } as NavEntry,
                { kind: 'item', label: 'Activities', icon: <CategoryRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToAdminSection('project-activities'), active: onAdminSection('project-activities'), indent: true } as NavEntry,
                { kind: 'item', label: 'Components', icon: <ExtensionRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToAdminSection('components'), active: onAdminSection('components'), indent: true } as NavEntry,
                { kind: 'item', label: 'Project Types', icon: <StyleRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToAdminSection('project-types'), active: onAdminSection('project-types'), indent: true } as NavEntry,
                { kind: 'item', label: 'Projects', icon: <FolderRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToAdminSection('projects'), active: onAdminSection('projects'), indent: true } as NavEntry,
                { kind: 'section', label: 'Leave Setting', sub: true } as NavEntry,
                { kind: 'item', label: 'Leave Types', icon: <LabelRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToAdminSection('leave-types'), active: onAdminSection('leave-types', 'leave'), indent: true } as NavEntry,
                { kind: 'section', label: 'Task Setting', sub: true } as NavEntry,
                { kind: 'item', label: 'Task Settings', icon: <TaskAltRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToAdminSection('task-settings'), active: onAdminSection('task-settings'), indent: true } as NavEntry,
                { kind: 'section', label: 'System' } as NavEntry,
                // Named for everything it holds: the leave year, the timesheet policy, the
                // public-holiday country and the working week all live on this one page.
                { kind: 'item', label: 'Organization', icon: <EventRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToAdminSection('organization'), active: onAdminSection('organization') } as NavEntry,
                { kind: 'item', label: 'Notification Settings', icon: <NotificationsActiveRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToAdminSection('reminders-notifications'), active: onAdminSection('reminders-notifications') } as NavEntry,
                // The faults the system hit — what the System Administrator's bell points at.
                { kind: 'item', label: 'System Log', icon: <BugReportRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToAdminSection('system-log'), active: onAdminSection('system-log') } as NavEntry,
            ] : []),
        ]
    } else if (isManagerUser) {
        // A manager reads two kinds of page: their own records and their team's.
        // Grouping by domain (Annual Leave / Time) interleaved the two, so
        // "My Leave" sat next to "Team Leave" and the manager's own timesheets next to
        // the team's. Group by whose records a page shows instead.
        navEntries = [
            { kind: 'section', label: 'Overview' },
            { kind: 'item', label: 'Dashboard', icon: <DashboardRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToDashboard(), active: onPage('/dashboard') },
            { kind: 'section', label: 'My Leave & Time' },
            { kind: 'item', label: 'My Leave', icon: <CalendarMonthRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToMyLeave('requests'), active: onPage('/my-leave', '/apply-leave') },
            { kind: 'item', label: 'My Attendance', icon: <AccessAlarmRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToAttendance(), active: onPage('/attendance') },
            // One entry for the week and its history: the page opens on the current week,
            // and the editor is a step from it, not a sibling in the menu.
            { kind: 'item', label: 'Timesheets', icon: <AccessTimeRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToTimesheets(), active: onPage('/timesheets', '/new-timesheet') },
            MANAGER_TEAM_MARK,
            { kind: 'section', label: 'My Team' },
            // First, as it is under HR's Leave & Time: the question box is the quickest way in.
            { kind: 'item', label: 'Assistant', icon: <AutoAwesomeRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToAssistant(), active: onPage('/assistant') },
            { kind: 'item', label: 'Team Leave', icon: <GroupRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToTeamLeave(), active: onPage('/leave-management') },
            { kind: 'item', label: 'Team Attendance', icon: <VisibilityRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToTeamAttendance(), active: onPage('/team-attendance') },
            // Not GroupRounded like Team Leave above: two entries in the same
            // section reading as the same icon is what made them hard to tell apart.
            { kind: 'item', label: 'Approve Timesheets', icon: <FactCheckRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToTeamTimesheets(), active: onPage('/timesheets-management') },
            approvedProjectsEntry,
        ]
        // The topbar's My work / My team switch decides which half of the menu is drawn;
        // the Overview group (Dashboard) stays either way.
        const split = navEntries.indexOf(MANAGER_TEAM_MARK)
        const mine = navEntries.slice(0, split)
        const team = navEntries.slice(split + 1)
        // A page of one half keeps its own half showing, whatever the switch last said.
        const showTeam = managerViewForPath(path, uiStore.dashboardView) === 'team'
        navEntries = showTeam
            ? [...mine.slice(0, 2), ...team]
            : mine
    } else {
        navEntries = [
            { kind: 'section', label: 'Overview' },
            { kind: 'item', label: 'Dashboard', icon: <DashboardRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToDashboard(), active: onPage('/dashboard') },
            { kind: 'section', label: 'Leave' },
            { kind: 'item', label: 'My Leave', icon: <CalendarMonthRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToMyLeave('requests'), active: onPage('/my-leave', '/apply-leave') },
            { kind: 'section', label: 'Time' },
            { kind: 'item', label: 'My Attendance', icon: <AccessAlarmRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToAttendance(), active: onPage('/attendance') },
            // One entry for the week and its history: the page opens on the current week,
            // and the editor is a step from it, not a sibling in the menu.
            { kind: 'item', label: 'Timesheets', icon: <AccessTimeRoundedIcon sx={{ fontSize: 18 }} />, onClick: () => uiStore.navigateToTimesheets(), active: onPage('/timesheets', '/new-timesheet') },
        ]
    }

    return (
        <>
            <ThemeProvider theme={sidebarTheme}>
            <Drawer
                variant="permanent"
                sx={{
                    width: 220,
                    flexShrink: 0,
                    [`& .MuiDrawer-paper`]: {
                        width: 220,
                        boxSizing: 'border-box',
                        bgcolor: 'background.paper',
                        borderRight: 1,
                        borderColor: 'divider',
                        display: 'flex',
                        flexDirection: 'column',
                    },
                }}
            >
                {/* Logo */}
                <Box sx={{ px: 2.5, py: 2.5, borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}>
                    <Typography sx={{ fontSize: 16, fontWeight: 600, color: 'text.primary', letterSpacing: '0.02em' }}>
                        Jenus People
                    </Typography>
                    <Typography sx={{ fontSize: 11, color: 'text.secondary', mt: 0.25 }}>
                        Leave &amp; Timesheet
                    </Typography>
                </Box>

                {/* Nav */}
                <Box
                    sx={{
                        flex: 1,
                        // Without this the list grows past the drawer instead of
                        // scrolling inside it, and the account footer below overlaps
                        // whichever entry is last (flex items default to
                        // min-height: auto, which refuses to shrink below content).
                        minHeight: 0,
                        py: 1,
                        overflowY: 'auto',
                        // Keep scrolling functional but hide the scrollbar chrome.
                        scrollbarWidth: 'none', // Firefox
                        msOverflowStyle: 'none', // IE / legacy Edge
                        '&::-webkit-scrollbar': { display: 'none' }, // Chrome / Safari / Edge
                    }}
                >
                    {navEntries.map((entry, i) => {
                        if (entry.kind === 'section') {
                            return (
                                <Typography
                                    key={`section-${i}`}
                                    sx={{
                                        px: entry.sub ? 3 : 1.75,
                                        pt: i === 0 ? 0.5 : entry.sub ? 1 : 1.5,
                                        pb: 0.5,
                                        fontSize: entry.sub ? 9.5 : 10,
                                        fontWeight: 600,
                                        color: 'text.disabled',
                                        textTransform: 'uppercase',
                                        letterSpacing: '0.06em',
                                        opacity: entry.sub ? 0.8 : 1,
                                    }}
                                >
                                    {entry.label}
                                </Typography>
                            )
                        }

                        return (
                            <Box
                                key={`item-${i}`}
                                aria-current={entry.active ? 'page' : undefined}
                                onClick={entry.onClick}
                                sx={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 1.25,
                                    px: 1.75,
                                    pl: entry.indent ? 3 : 1.75,
                                    py: 0.85,
                                    cursor: 'pointer',
                                    color: entry.active ? 'text.primary' : 'text.secondary',
                                    bgcolor: entry.active ? 'action.selected' : 'transparent',
                                    borderLeft: '3px solid',
                                    borderLeftColor: entry.active ? 'primary.main' : 'transparent',
                                    fontSize: 13,
                                    transition: 'all 0.15s',
                                    '&:hover': {
                                        bgcolor: 'action.hover',
                                        color: 'text.primary',
                                    },
                                }}
                            >
                                <Box sx={{ width: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'inherit' }}>
                                    {entry.icon}
                                </Box>
                                <Typography sx={{ fontSize: 13, fontWeight: 500, color: 'inherit' }}>
                                    {entry.label}
                                </Typography>
                            </Box>
                        )
                    })}
                </Box>

                {/* Footer */}
                <Box sx={{ px: 1.75, py: 1.75, borderTop: 1, borderColor: 'divider', flexShrink: 0 }}>
                    <Tooltip title="Account options" placement="right">
                        <Stack
                            direction="row"
                            spacing={1.25}
                            alignItems="center"
                            onClick={(e) => setProfileAnchorEl(e.currentTarget)}
                            sx={{
                                cursor: 'pointer',
                                borderRadius: 1,
                                p: 0.75,
                                '&:hover': { bgcolor: 'action.hover' },
                            }}
                        >
                            <Avatar
                                src={resolveFileUrl(authStore.user?.imageUrl)}
                                sx={{ width: 32, height: 32, fontSize: 12, fontWeight: 600, bgcolor: 'primary.main', color: 'primary.contrastText', flexShrink: 0 }}
                            >
                                {initials}
                            </Avatar>
                            <Box sx={{ minWidth: 0 }}>
                                <Typography sx={{ fontSize: 12, fontWeight: 500, color: 'text.primary', lineHeight: 1.3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {displayName}
                                </Typography>
                                <Typography sx={{ fontSize: 10, color: 'text.secondary', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {roleLabel}
                                </Typography>
                            </Box>
                        </Stack>
                    </Tooltip>

                    <Menu
                        anchorEl={profileAnchorEl}
                        open={Boolean(profileAnchorEl)}
                        onClose={() => setProfileAnchorEl(null)}
                        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
                        transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
                    >
                        <MenuItem disabled>
                            <ListItemText
                                primary={displayName}
                                secondary={authStore.user?.email}
                                slotProps={{ primary: { fontWeight: 600 } }}
                            />
                        </MenuItem>
                        <Divider />
                        <MenuItem onClick={handleEditClick}>
                            <ListItemIcon><EditRoundedIcon fontSize="small" /></ListItemIcon>
                            Edit profile
                        </MenuItem>
                        <MenuItem onClick={() => void handleSignOut()}>
                            <ListItemIcon><LogoutRoundedIcon fontSize="small" /></ListItemIcon>
                            Sign out
                        </MenuItem>
                    </Menu>
                </Box>
            </Drawer>
            </ThemeProvider>

            {/* Edit profile dialog */}
            <AppDialog open={isEditOpen} onClose={() => setIsEditOpen(false)} maxWidth="sm">
                <AppDialogTitle>Edit profile</AppDialogTitle>
                <AppDialogContent>
                    <Stack spacing={2}>
                        <Stack direction="row" spacing={1.5} alignItems="center">
                            <Avatar src={resolveFileUrl(authStore.user?.imageUrl)} sx={{ width: 44, height: 44 }}>
                                {initials}
                            </Avatar>
                            <Button
                                component="label"
                                variant="outlined"
                                startIcon={uploadImageMutation.isPending ? <CircularProgress size={16} color="inherit" /> : <UploadRoundedIcon />}
                                disabled={uploadImageMutation.isPending}
                                sx={{ textTransform: 'none' }}
                            >
                                {uploadImageMutation.isPending ? 'Uploading...' : 'Upload photo'}
                                <input type="file" accept="image/*" hidden onChange={(e) => void handleImageSelected(e)} />
                            </Button>
                        </Stack>

                        <TextField
                            label="Display name"
                            {...register('displayName')}
                            error={!!errors.displayName}
                            helperText={errors.displayName?.message}
                            required
                            fullWidth
                        />

                        <TextField
                            label="Email"
                            type="email"
                            {...register('email')}
                            error={!!errors.email}
                            helperText={errors.email?.message}
                            required
                            fullWidth
                        />

                        {emailChanged && (
                            <TextField
                                label="Current password"
                                type="password"
                                autoComplete="current-password"
                                {...register('currentPassword')}
                                error={!!errors.currentPassword}
                                helperText={errors.currentPassword?.message ?? 'Needed to change the email you sign in with.'}
                                required
                                fullWidth
                            />
                        )}

                        <TextField
                            label="Phone number"
                            type="tel"
                            inputProps={{ inputMode: 'numeric', pattern: '[0-9+\\s()-]*' }}
                            {...register('phoneNumber')}
                            error={!!errors.phoneNumber}
                            helperText={errors.phoneNumber?.message}
                            fullWidth
                        />

                        {/* `max` is the youngest allowed date of birth, not today — same
                            as the admin dialogs. The picker should not offer a date the
                            form is about to refuse. */}
                        <TextField
                            label="Date of birth"
                            type="date"
                            required
                            {...register('dateOfBirth')}
                            error={!!errors.dateOfBirth}
                            helperText={errors.dateOfBirth?.message ?? 'Used for birthday reminders.'}
                            slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: latestAllowedDateOfBirth() } }}
                            fullWidth
                        />

                        {/* `hasChildren` is still seeded on open and still submitted
                            unchanged while this is hidden: a dialog that stops showing a
                            field must not silently clear the answer stored behind it. */}
                        {shouldShowChildren && (
                            <ChildrenSection
                                hasChildren={hasChildren}
                                onHasChildrenChange={setHasChildren}
                                disabled={updateProfileMutation.isPending}
                            />
                        )}

                        {shouldShowDepartment && (
                            <TextField
                                label="Department"
                                value={authStore.user?.departmentName ?? ''}
                                helperText="Contact an administrator to change your department."
                                disabled
                                fullWidth
                            />
                        )}

                        {updateProfileMutation.isError && (
                            <Alert severity="error">
                                {getApiErrorMessage(updateProfileMutation.error, 'Unable to update profile.')}
                            </Alert>
                        )}
                    </Stack>
                </AppDialogContent>
                <AppDialogActions>
                    <Button variant="outlined" onClick={() => setIsEditOpen(false)} disabled={updateProfileMutation.isPending} sx={cancelBtnSx}>
                        Cancel
                    </Button>
                    <Button
                        variant="contained"
                        onClick={() => void onEditSubmit()}
                        sx={saveBtnSx}
                        disabled={updateProfileMutation.isPending}
                        startIcon={updateProfileMutation.isPending ? <CircularProgress size={16} color="inherit" /> : null}
                    >
                        Save
                    </Button>
                </AppDialogActions>
            </AppDialog>
        </>
    )
})

export default Sidebar
