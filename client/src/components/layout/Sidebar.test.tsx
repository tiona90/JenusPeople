import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserInfo } from '../../lib/types'
import Sidebar from './Sidebar'

/**
 * The children block on the sidebar's own Edit profile dialog exists for one
 * reason: `HasChildren` and the rows behind it are what decide whether Maternity
 * and Paternity Leave are offered to that person. A System Administrator is never offered
 * either — the role's navigation carries no "Request Leave" and no "My Leave" —
 * so the question asked them about their own family and then fed nothing.
 *
 * These tests fail if the block comes back for a System Administrator, or if hiding it ever
 * costs an employee theirs.
 */
vi.mock('../../lib/api')
vi.mock('../../lib/mobx')

const mobx = vi.mocked(await import('../../lib/mobx'))
const api = vi.mocked(await import('../../lib/api'))

const ADMIN: UserInfo = {
    id: 'u-admin',
    userName: 'admin@worktrack.com',
    email: 'admin@worktrack.com',
    displayName: 'Admin User',
    imageUrl: '',
    // Null, not false — a System Administrator has no department, which is what makes the
    // department field below the children block hidden for them too.
    departmentId: null,
    roles: ['System Administrator'],
}

const EMPLOYEE: UserInfo = {
    ...ADMIN,
    id: 'u-emp',
    userName: 'maria@worktrack.com',
    email: 'maria@worktrack.com',
    displayName: 'Maria Georgiou',
    departmentId: 2,
    departmentName: 'Finance',
    roles: ['Employee'],
}

beforeEach(() => {
    vi.clearAllMocks()
})

/** Renders the sidebar as `user` and opens the Edit profile dialog. */
function openEditProfile(user: UserInfo) {
    mobx.useStore.mockReturnValue({
        authStore: { user, setUserProfile: vi.fn() },
        uiStore: { sidebarMode: 'light' },
    } as never)

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
        <MemoryRouter initialEntries={['/dashboard']}>
            <QueryClientProvider client={queryClient}>
                <Sidebar />
            </QueryClientProvider>
        </MemoryRouter>,
    )

    fireEvent.click(screen.getByText(user.displayName))
    fireEvent.click(screen.getByText('Edit profile'))
}

/**
 * A changed email is a takeover step, so the server asks for the current
 * password with it (AccountController.EmailChangeNeedsPasswordMessage). The field
 * appears only once the email is edited, and is sent with the save.
 */
// The profile form requires a date of birth, so the save needs one on file.
const EMPLOYEE_WITH_DOB: UserInfo = { ...EMPLOYEE, dateOfBirth: '1990-04-12' }

describe('Changing the email asks for the current password', () => {
    it('does not ask while the email is unchanged', () => {
        openEditProfile(EMPLOYEE_WITH_DOB)

        expect(screen.queryByLabelText(/Current password/)).toBeNull()
    })

    it('asks once the email is edited, and sends it with the save', async () => {
        api.updateProfile.mockResolvedValue({
            message: 'ok', displayName: EMPLOYEE.displayName, email: EMPLOYEE.email, phoneNumber: null,
            dateOfBirth: null, departmentId: 2, departmentName: 'Finance', hasChildren: null,
        })
        openEditProfile(EMPLOYEE_WITH_DOB)

        fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'maria.new@worktrack.com' } })
        fireEvent.change(await screen.findByLabelText(/Current password/), { target: { value: 'Secret-1!' } })
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(api.updateProfile).toHaveBeenCalled())
        expect(api.updateProfile.mock.calls[0][0]).toMatchObject({
            email: 'maria.new@worktrack.com',
            currentPassword: 'Secret-1!',
        })
    })

    it('holds the save until the password is given', async () => {
        openEditProfile(EMPLOYEE_WITH_DOB)

        fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'maria.new@worktrack.com' } })
        await screen.findByLabelText(/Current password/)
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))

        expect(await screen.findByText('Enter your current password to change your email.')).toBeTruthy()
        expect(api.updateProfile).not.toHaveBeenCalled()
    })
})

describe('Edit profile asks about children only where the answer is used', () => {
    it('does not ask a System Administrator about their own children', () => {
        openEditProfile(ADMIN)

        expect(screen.getByRole('dialog')).toBeTruthy()
        expect(screen.queryByText('Do you have children?')).toBeNull()
    })

    it('still asks an employee', () => {
        openEditProfile(EMPLOYEE)

        expect(screen.getByText('Do you have children?')).toBeTruthy()
    })
})

/**
 * The two administrators are disjoint. An HR Administrator runs Leave & Time —
 * Leave Management, Attendance and Timesheets company-wide — and none of the system
 * administration. A System Administrator has People, Configuration and System and
 * no Leave & Time. App.tsx gates the routes behind each section the same way.
 */
describe('Navigation offered to each administrator role', () => {
    function renderSidebarAs(user: UserInfo) {
        mobx.useStore.mockReturnValue({
            authStore: { user },
            uiStore: { sidebarMode: 'light' },
        } as never)

        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        render(
            <MemoryRouter initialEntries={['/dashboard']}>
                <QueryClientProvider client={queryClient}>
                    <Sidebar />
                </QueryClientProvider>
            </MemoryRouter>,
        )
    }

    const HR_ADMIN: UserInfo = { ...ADMIN, id: 'u-hr', email: 'hr@worktrack.com', userName: 'hr@worktrack.com', displayName: 'Helen HR', roles: ['HR Administrator'] }

    it('gives an HR Administrator Leave & Time and nothing under People, Configuration or System', () => {
        renderSidebarAs(HR_ADMIN)

        expect(screen.getByText('Dashboard')).toBeInTheDocument()
        expect(screen.getByText('Leave Management')).toBeInTheDocument()
        expect(screen.getByText('Attendance')).toBeInTheDocument()
        expect(screen.getByText('Approve Timesheets')).toBeInTheDocument()

        for (const hidden of ['People', 'Users', 'Departments', 'Configuration', 'Projects', 'Leave Types', 'Task Settings', 'System', 'Organization', 'Notification Settings', 'System Log']) {
            expect(screen.queryByText(hidden)).not.toBeInTheDocument()
        }
        expect(screen.getByText('HR Administrator')).toBeInTheDocument()
    })

    it('gives a System Administrator People, Configuration and System, and no Leave & Time', () => {
        renderSidebarAs(ADMIN)

        for (const shown of ['Users', 'Departments', 'Projects', 'Leave Types', 'Task Settings', 'Organization', 'Notification Settings', 'System Log']) {
            expect(screen.getByText(shown)).toBeInTheDocument()
        }
        for (const hidden of ['Leave & Time', 'Leave Management', 'Attendance', 'Timesheets', 'Approve Timesheets']) {
            expect(screen.queryByText(hidden)).not.toBeInTheDocument()
        }
        expect(screen.getByText('Administrator')).toBeInTheDocument()
    })
})

function renderSidebarAs(user: UserInfo, path = '/dashboard', dashboardView: 'mine' | 'team' = 'team') {
    mobx.useStore.mockReturnValue({ authStore: { user }, uiStore: { sidebarMode: 'light', dashboardView } } as never)
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
        <MemoryRouter initialEntries={[path]}>
            <QueryClientProvider client={queryClient}>
                <Sidebar />
            </QueryClientProvider>
        </MemoryRouter>,
    )
}

describe('Tasks is offered to Managers and HR Administrators only', () => {
    it.each([
        ['Manager', true],
        ['HR Administrator', true],
        // An Employee meets their tasks in the timesheet editor's Task column instead.
        ['Employee', false],
        ['System Administrator', false],
    ])('%s sees Tasks: %s', (role, shown) => {
        renderSidebarAs({ ...EMPLOYEE, roles: [role] as UserInfo['roles'] })
        expect(screen.queryByText('Approved Projects') != null).toBe(shown)
    })

    // It sits with the team pages, right after Approve Timesheets: under My Team for a
    // Manager, under Leave & Time for an HR Administrator. There is no Collaboration section.
    it.each([
        ['Manager', 'My Team'],
        ['HR Administrator', 'Leave & Time'],
    ])('puts Approved Projects after Approve Timesheets for a %s, under %s', (role, section) => {
        renderSidebarAs({ ...EMPLOYEE, roles: [role] as UserInfo['roles'] })
        const heading = screen.getByText(section)
        const approve = screen.getByText('Approve Timesheets')
        const tasks = screen.getByText('Approved Projects')
        expect(heading.compareDocumentPosition(approve) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        expect(approve.compareDocumentPosition(tasks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        expect(screen.queryByText('Collaboration')).toBeNull()
    })
})

describe('One Timesheets entry for the people who keep one', () => {
    const MANAGER: UserInfo = { ...EMPLOYEE, roles: ['Manager'] }
    const HR: UserInfo = { ...EMPLOYEE, departmentId: null, roles: ['HR Administrator'] }

    it.each([['Employee', EMPLOYEE], ['Manager', MANAGER]])('gives a %s one Timesheets entry and no Submit Timesheet', (_role, user) => {
        renderSidebarAs(user, '/dashboard', 'mine')
        expect(screen.getAllByText('Timesheets')).toHaveLength(1)
        expect(screen.queryByText('Submit Timesheet')).toBeNull()
        expect(screen.queryByText('My Timesheets')).toBeNull()
    })

    it.each([['/timesheets'], ['/new-timesheet']])('highlights Timesheets on %s', (path) => {
        renderSidebarAs(MANAGER, path)
        expect(screen.getByText('Timesheets').closest('[aria-current]')).toHaveAttribute('aria-current', 'page')
        // The own-pages half is showing, so the team's entry is not drawn at all.
        expect(screen.queryByText('Approve Timesheets')).toBeNull()
    })

    it("does not highlight Timesheets on a Manager's Approve Timesheets", () => {
        renderSidebarAs(MANAGER, '/timesheets-management')
        expect(screen.getByText('Approve Timesheets').closest('[aria-current]')).toHaveAttribute('aria-current', 'page')
        // The team half is showing, so the manager's own Timesheets entry is not drawn.
        expect(screen.queryByText('Timesheets')).toBeNull()
    })

    it("leaves an HR Administrator's navigation as it was", () => {
        renderSidebarAs(HR)
        expect(screen.queryByText('Submit Timesheet')).toBeNull()
        expect(screen.queryByText('My Timesheets')).toBeNull()
        // HR's own entry under Leave & Time is "Approve Timesheets" (the review page), and nothing else.
        expect(screen.getAllByText(/Timesheets/)).toHaveLength(1)
    })
})

describe("A Manager's menu follows the dashboard switch", () => {
    const MANAGER: UserInfo = { ...EMPLOYEE, roles: ['Manager'] }

    it('shows only their own pages on My work', () => {
        renderSidebarAs(MANAGER, '/dashboard', 'mine')
        expect(screen.getByText('My Leave')).toBeInTheDocument()
        expect(screen.getByText('Timesheets')).toBeInTheDocument()
        expect(screen.queryByText('Team Leave')).toBeNull()
        expect(screen.queryByText('Approved Projects')).toBeNull()
        expect(screen.getByText('Dashboard')).toBeInTheDocument()
    })

    it("shows only their team's pages on My team", () => {
        renderSidebarAs(MANAGER, '/dashboard', 'team')
        expect(screen.getByText('Team Leave')).toBeInTheDocument()
        expect(screen.getByText('Approved Projects')).toBeInTheDocument()
        expect(screen.queryByText('My Leave')).toBeNull()
        expect(screen.getByText('Dashboard')).toBeInTheDocument()
    })

    it('keeps the half a page belongs to, whatever the switch says', () => {
        renderSidebarAs(MANAGER, '/team-attendance', 'mine')
        expect(screen.getByText('Team Attendance').closest('[aria-current]')).toHaveAttribute('aria-current', 'page')
    })
})

describe('The Assistant is offered to HR Administrators and Managers', () => {
    it.each([
        ['HR Administrator', true],
        ['System Administrator', false],
        ['Manager', true],
        ['Employee', false],
    ])('%s sees Assistant: %s', (role, shown) => {
        renderSidebarAs({ ...EMPLOYEE, roles: [role] as UserInfo['roles'] })
        expect(screen.queryByText('Assistant') != null).toBe(shown)
    })

    it("puts the Manager's Assistant first in My Team, and keeps the team half showing on its page", () => {
        renderSidebarAs({ ...EMPLOYEE, roles: ['Manager'] }, '/assistant', 'mine')
        const labels = ['Assistant', 'Team Leave', 'Team Attendance', 'Approve Timesheets', 'Approved Projects']
        const order = labels.map((l) => screen.getByText(l))
        for (let i = 1; i < order.length; i++) {
            expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        }
        expect(screen.getByText('Assistant').closest('[aria-current]')).toHaveAttribute('aria-current', 'page')
    })
})
