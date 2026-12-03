import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TaskDialog from './TaskDialog'
import { DEFAULT_TASK_SETTINGS } from '../../lib/task-settings'
import type { WorkTaskSettings } from '../../lib/api/work-task-settings'

// Most tests are about something else, so they leave the due date and target hours
// optional rather than filling both in every time; the defaults have their own test.
const DATES_OPTIONAL: WorkTaskSettings = { ...DEFAULT_TASK_SETTINGS, dueDateRequirement: 'Optional', targetHoursRequirement: 'Optional' }

vi.mock('../../lib/api', () => ({
    getWorkTaskDepartments: vi.fn(),
    getWorkTaskAssignees: vi.fn(),
    getWorkTaskProjects: vi.fn(),
    createWorkTask: vi.fn(),
    addWorkTaskAttachment: vi.fn(),
    updateWorkTask: vi.fn(),
    updateWorkTaskStatus: vi.fn(),
    getWorkTaskSettings: vi.fn(),
    WORK_TASK_SETTINGS_KEY: ['work-tasks', 'settings'],
}))
vi.mock('../../lib/api/settings', () => ({ getAppSettings: vi.fn() }))
vi.mock('../../lib/api/holidays', () => ({ getHolidays: vi.fn() }))
const api = {
    ...vi.mocked(await import('../../lib/api')),
    ...vi.mocked(await import('../../lib/api/settings')),
    ...vi.mocked(await import('../../lib/api/holidays')),
}

// Each test drives several MUI Selects, which jsdom renders slowly: alone the heaviest
// takes ~4s, so under a loaded machine the 5s default is a coin toss, not a signal.
vi.setConfig({ testTimeout: 15_000 })

function renderDialog({ personal = false, currentUserId }: { personal?: boolean; currentUserId?: string } = {}) {
    const onSaved = vi.fn()
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
        <QueryClientProvider client={queryClient}>
            <TaskDialog open task={null} personal={personal} currentUserId={currentUserId} onClose={vi.fn()} onSaved={onSaved} />
        </QueryClientProvider>,
    )
    return { onSaved }
}

async function choose(label: string, option: string) {
    fireEvent.mouseDown(screen.getByRole('combobox', { name: new RegExp(`^${label}`) }))
    fireEvent.click(await screen.findByRole('option', { name: option }))
    const listbox = screen.queryByRole('listbox')
    if (listbox) {
        fireEvent.keyDown(listbox, { key: 'Escape' })
        await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    }
}

beforeEach(() => {
    vi.clearAllMocks()
    api.getWorkTaskDepartments.mockResolvedValue([{ id: 1, name: 'Sales' }, { id: 2, name: 'Ops' }])
    api.getWorkTaskAssignees.mockImplementation(async (departmentId: number) =>
        departmentId === 1
            ? [{ userId: 'u-sam', displayName: 'Sam Sales' }, { userId: 'u-hana', displayName: 'Hana HR' }]
            : [{ userId: 'u-olga', displayName: 'Olga Ops' }, { userId: 'u-hana', displayName: 'Hana HR' }])
    api.getWorkTaskProjects.mockImplementation(async (departmentId: number) =>
        departmentId === 1 ? [{ id: 10, name: 'CRM Rollout', code: 'CRM' }] : [{ id: 12, name: 'Ops Tooling', code: 'OPT' }])
    api.getWorkTaskSettings.mockResolvedValue(DATES_OPTIONAL)
    api.getAppSettings.mockResolvedValue({
        workingDays: 'mon-fri', workingDaysCustom: '', workingHoursStart: '09:00', workingHoursEnd: '17:00', breakMode: 'none',
    } as never)
    api.getHolidays.mockResolvedValue([{ date: '2026-10-28', localName: 'Ochi Day', englishName: 'Ochi Day', countryCode: 'CY' }])
})

describe('TaskDialog', () => {
    it('uploads the files picked for a new task once it exists, and reports any refused', async () => {
        api.createWorkTask.mockResolvedValue({ id: 42 } as never)
        api.addWorkTaskAttachment
            .mockResolvedValueOnce({} as never)
            .mockRejectedValueOnce({ response: { data: { message: 'Only PDF files are accepted here.' } } })
        const { onSaved } = renderDialog()
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Brief' } })
        await choose('Department', 'Sales')
        await choose('Project', 'CRM Rollout')
        fireEvent.change(screen.getByTestId('task-attachment-input'), {
            target: { files: [new File(['x'], 'brief.pdf'), new File(['y'], 'photo.png')] },
        })
        expect(screen.getByText('photo.png')).toBeInTheDocument()
        expect(api.addWorkTaskAttachment).not.toHaveBeenCalled()

        fireEvent.click(screen.getByRole('button', { name: 'Create task' }))

        await waitFor(() => expect(onSaved).toHaveBeenCalled())
        expect(api.addWorkTaskAttachment).toHaveBeenNthCalledWith(1, 42, expect.objectContaining({ name: 'brief.pdf' }))
        expect(api.addWorkTaskAttachment).toHaveBeenNthCalledWith(2, 42, expect.objectContaining({ name: 'photo.png' }))
        expect(onSaved.mock.calls[0][0]).toMatch(/photo\.png/)
    })

    it('shows the department read-only when the caller covers only one', async () => {
        api.getWorkTaskDepartments.mockResolvedValue([{ id: 1, name: 'Sales' }])
        renderDialog({ personal: true })

        const department = await screen.findByRole('textbox', { name: /^Department/ })
        await waitFor(() => expect(department).toHaveValue('Sales'))
        expect(department).toHaveAttribute('readonly')
        expect(screen.queryByRole('combobox', { name: /^Department/ })).toBeNull()
        await waitFor(() => expect(api.getWorkTaskProjects).toHaveBeenCalledWith(1))
    })

    it("offers an Employee's own task no assignee picker and lets the server assign it to them", async () => {
        api.createWorkTask.mockResolvedValue({} as never)
        const { onSaved } = renderDialog({ personal: true })
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'My own' } })
        await choose('Department', 'Sales')
        await choose('Project', 'CRM Rollout')

        expect(screen.queryByRole('combobox', { name: /^Assignees/ })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Create task' }))

        await waitFor(() => expect(onSaved).toHaveBeenCalled())
        expect(api.createWorkTask).toHaveBeenCalledWith(expect.objectContaining({ title: 'My own', assigneeIds: [] }))
        expect(api.getWorkTaskAssignees).not.toHaveBeenCalled()
    })

    it('loads assignees for the chosen department and clears one that no longer fits', async () => {
        renderDialog()
        await choose('Department', 'Sales')
        await choose('Project', 'CRM Rollout')
        await choose('Assignees', 'Sam Sales')
        await choose('Department', 'Ops')

        await waitFor(() => expect(api.getWorkTaskAssignees).toHaveBeenCalledWith(2))
        expect(within(screen.getByRole('combobox', { name: /^Assignees/ })).queryByText('Sam Sales')).toBeNull()
    })

    it('sends no assignees for everyone in the department, and says so', async () => {
        api.createWorkTask.mockResolvedValue({} as never)
        const { onSaved } = renderDialog()
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Chase notes' } })
        await choose('Department', 'Sales')
        await choose('Project', 'CRM Rollout')

        expect(await screen.findByText(/All 2 Managers and Employees in the department/)).toBeInTheDocument()
        expect(within(screen.getByRole('combobox', { name: /^Assignees/ })).getByText('Everyone in the department')).toBeInTheDocument()
        fireEvent.click(screen.getByRole('button', { name: 'Create task' }))

        await waitFor(() => expect(onSaved).toHaveBeenCalled())
        expect(api.createWorkTask).toHaveBeenCalledWith(expect.objectContaining({ assigneeIds: [] }))
    })

    it('clears a picked list back to everyone from the menu', async () => {
        api.createWorkTask.mockResolvedValue({} as never)
        renderDialog()
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Chase notes' } })
        await choose('Department', 'Sales')
        await choose('Project', 'CRM Rollout')
        await choose('Assignees', 'Sam Sales')
        await choose('Assignees', 'Everyone in the department')
        fireEvent.click(screen.getByRole('button', { name: 'Create task' }))

        await waitFor(() => expect(api.createWorkTask).toHaveBeenCalledWith(expect.objectContaining({ assigneeIds: [] })))
    })

    it('holds Create when the department has nobody to assign', async () => {
        api.getWorkTaskAssignees.mockResolvedValue([])
        renderDialog()
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Chase notes' } })
        await choose('Department', 'Sales')
        await choose('Project', 'CRM Rollout')

        expect(await screen.findByText('Nobody in this department can be assigned a task')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Create task' })).toBeDisabled()
    })

    it('holds Create until title, department and assignee are set', async () => {
        renderDialog()
        const create = screen.getByRole('button', { name: 'Create task' })
        expect(create).toBeDisabled()

        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: '   ' } })
        await choose('Department', 'Sales')
        await choose('Project', 'CRM Rollout')
        await choose('Assignees', 'Sam Sales')
        expect(create).toBeDisabled()

        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Chase notes' } })
        expect(create).toBeEnabled()
    })

    it('posts the request and reports success', async () => {
        api.createWorkTask.mockResolvedValue({} as never)
        const { onSaved } = renderDialog()
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: ' Chase notes ' } })
        await choose('Department', 'Sales')
        await choose('Project', 'CRM Rollout')
        await choose('Assignees', 'Sam Sales')
        fireEvent.click(screen.getByRole('button', { name: 'Create task' }))

        await waitFor(() => expect(onSaved).toHaveBeenCalled())
        expect(api.createWorkTask).toHaveBeenCalledWith({
            title: 'Chase notes', description: null, departmentId: 1, projectId: 10, projectTypeId: null, assigneeIds: ['u-sam'], startDate: null, dueDate: null, targetHours: null, approvalDays: null, priority: 'Normal',
        })
    })

    it('fills target hours from approval days and locks the field; dates alone do not fill it', async () => {
        api.createWorkTask.mockResolvedValue({} as never)
        const { onSaved } = renderDialog()
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Migrate' } })
        await choose('Department', 'Sales')
        await choose('Project', 'CRM Rollout')

        // Setting start + due dates should NOT fill target hours.
        fireEvent.change(screen.getByLabelText(/^Start date/), { target: { value: '2026-10-19' } })
        fireEvent.change(screen.getByLabelText(/^Due date/), { target: { value: '2026-10-30' } })
        const hours = screen.getByRole('spinbutton', { name: /^Target hours/ })
        expect(hours).toHaveValue(null)
        expect(hours).not.toHaveAttribute('readonly')

        // 9 approval days × 8h = 72h.
        fireEvent.change(screen.getByRole('spinbutton', { name: /^Approval days/ }), { target: { value: '9' } })
        await waitFor(() => expect(hours).toHaveValue(72))
        expect(screen.getByText('9 working days × 8h — from approval days')).toBeInTheDocument()
        expect(hours).toHaveAttribute('readonly')

        fireEvent.click(screen.getByRole('button', { name: 'Create task' }))
        await waitFor(() => expect(onSaved).toHaveBeenCalled())
        // Both are stored: the days as entered, the hours as computed.
        expect(api.createWorkTask).toHaveBeenCalledWith(expect.objectContaining({ targetHours: 72, approvalDays: 9 }))

        // Clearing approval days unlocks the field, keeping the last figure.
        fireEvent.change(screen.getByRole('spinbutton', { name: /^Approval days/ }), { target: { value: '' } })
        await waitFor(() => expect(hours).not.toHaveAttribute('readonly'))
        expect(hours).toHaveValue(72)
    })

    it('holds Create while the start date is after the due date', async () => {
        renderDialog()
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Migrate' } })
        await choose('Department', 'Sales')
        await choose('Project', 'CRM Rollout')
        fireEvent.change(screen.getByLabelText(/^Start date/), { target: { value: '2026-10-30' } })
        fireEvent.change(screen.getByLabelText(/^Due date/), { target: { value: '2026-10-19' } })

        expect(screen.getByText('The start date cannot be after the due date.')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Create task' })).toBeDisabled()
    })

    it('opens clean after a failed save was cancelled', async () => {
        api.createWorkTask.mockRejectedValue(new Error('The assignee must be an active Manager or HR Administrator who covers this department.'))
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        const ui = (open: boolean) => (
            <QueryClientProvider client={queryClient}>
                <TaskDialog open={open} task={null} onClose={vi.fn()} onSaved={vi.fn()} />
            </QueryClientProvider>
        )
        const { rerender } = render(ui(true))
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Chase notes' } })
        await choose('Department', 'Sales')
        await choose('Project', 'CRM Rollout')
        await choose('Assignees', 'Sam Sales')
        fireEvent.click(screen.getByRole('button', { name: 'Create task' }))
        expect(await screen.findByRole('alert')).toBeInTheDocument()

        rerender(ui(false))
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
        rerender(ui(true))

        await screen.findByRole('dialog')
        expect(screen.queryByRole('alert')).toBeNull()
    })

    it("loads the chosen department's projects and clears one from another department", async () => {
        renderDialog()
        await choose('Department', 'Sales')
        await choose('Project', 'CRM Rollout')
        await choose('Department', 'Ops')

        await waitFor(() => expect(api.getWorkTaskProjects).toHaveBeenCalledWith(2))
        expect(within(screen.getByRole('combobox', { name: /^Project/ })).queryByText('CRM Rollout')).toBeNull()
    })

    it("offers the chosen project's types, posts the one picked, and drops it when the project changes", async () => {
        api.getWorkTaskProjects.mockResolvedValue([
            { id: 10, name: 'CRM Rollout', code: 'CRM', types: [{ id: 3, name: 'Issue', icon: '🐞' }, { id: 4, name: 'Support', icon: '🛠️' }] },
            { id: 11, name: 'Payroll', code: 'PAY', types: [] },
        ])
        api.createWorkTask.mockResolvedValue({} as never)
        const { onSaved } = renderDialog()
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Chase notes' } })
        await choose('Department', 'Sales')
        await choose('Assignees', 'Sam Sales')
        expect(screen.getByText('Choose a project first')).toBeInTheDocument()

        await choose('Project', 'Payroll')
        expect(await screen.findByText('This project has no types')).toBeInTheDocument()

        await choose('Project', 'CRM Rollout')
        await choose('Type', '🐞 Issue')
        await choose('Project', 'Payroll')
        await waitFor(() => expect(within(screen.getByRole('combobox', { name: /^Type/ })).queryByText('🐞 Issue')).toBeNull())

        await choose('Project', 'CRM Rollout')
        await choose('Type', '🛠️ Support')
        fireEvent.click(screen.getByRole('button', { name: 'Create task' }))
        await waitFor(() => expect(onSaved).toHaveBeenCalled())
        expect(api.createWorkTask).toHaveBeenCalledWith(expect.objectContaining({ projectId: 10, projectTypeId: 4 }))
    })

    it('requires a type on a project classified by any, and not on one with none', async () => {
        api.getWorkTaskProjects.mockResolvedValue([
            { id: 10, name: 'CRM Rollout', code: 'CRM', types: [{ id: 3, name: 'Issue', icon: '🐞' }] },
            { id: 11, name: 'Payroll', code: 'PAY', types: [] },
        ])
        renderDialog()
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Chase notes' } })
        await choose('Department', 'Sales')
        await choose('Assignees', 'Sam Sales')
        const create = screen.getByRole('button', { name: 'Create task' })

        await choose('Project', 'CRM Rollout')
        expect(create).toBeDisabled()
        fireEvent.mouseDown(screen.getByRole('combobox', { name: /^Type/ }))
        expect(screen.queryByRole('option', { name: 'No type' })).toBeNull()
        fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })
        await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
        await choose('Type', '🐞 Issue')
        expect(create).toBeEnabled()

        await choose('Project', 'Payroll')
        await waitFor(() => expect(create).toBeEnabled())
    })

    it('holds Create until a project is chosen', async () => {
        renderDialog()
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Chase notes' } })
        await choose('Department', 'Sales')
        await choose('Assignees', 'Sam Sales')
        expect(screen.getByRole('button', { name: 'Create task' })).toBeDisabled()

        await choose('Project', 'CRM Rollout')
        expect(screen.getByRole('button', { name: 'Create task' })).toBeEnabled()
    })

    it('says so when the department has no active projects', async () => {
        api.getWorkTaskProjects.mockResolvedValue([])
        renderDialog()
        await choose('Department', 'Sales')

        expect(await screen.findByText('No active projects in this department')).toBeInTheDocument()
    })

    it('assigns several people and posts all of them', async () => {
        api.createWorkTask.mockResolvedValue({} as never)
        const { onSaved } = renderDialog()
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Chase notes' } })
        await choose('Department', 'Sales')
        await choose('Project', 'CRM Rollout')
        await choose('Assignees', 'Sam Sales')
        await choose('Assignees', 'Hana HR')
        fireEvent.click(screen.getByRole('button', { name: 'Create task' }))

        await waitFor(() => expect(onSaved).toHaveBeenCalled())
        expect(api.createWorkTask).toHaveBeenCalledWith(expect.objectContaining({ assigneeIds: ['u-sam', 'u-hana'] }))
    })

    it('lists the caller first as "Assign to me", and shows them as "Me" once picked', async () => {
        api.createWorkTask.mockResolvedValue({} as never)
        const { onSaved } = renderDialog({ currentUserId: 'u-hana' })
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Chase notes' } })
        await choose('Department', 'Sales')
        await choose('Project', 'CRM Rollout')

        fireEvent.mouseDown(screen.getByRole('combobox', { name: /^Assignees/ }))
        const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
        expect(options).toEqual(['Everyone in the department', 'Assign to me', 'Sam Sales'])
        fireEvent.click(screen.getByRole('option', { name: 'Assign to me' }))
        fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })
        await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())

        expect(screen.getByText('Me')).toBeInTheDocument()
        fireEvent.click(screen.getByRole('button', { name: 'Create task' }))
        await waitFor(() => expect(onSaved).toHaveBeenCalled())
        expect(api.createWorkTask).toHaveBeenCalledWith(expect.objectContaining({ assigneeIds: ['u-hana'] }))
    })

    it('keeps the people who cover the new department and drops the rest', async () => {
        api.createWorkTask.mockResolvedValue({} as never)
        const { onSaved } = renderDialog()
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Chase notes' } })
        await choose('Department', 'Sales')
        await choose('Assignees', 'Sam Sales')
        await choose('Assignees', 'Hana HR')
        await choose('Department', 'Ops')
        await waitFor(() => expect(api.getWorkTaskAssignees).toHaveBeenCalledWith(2))
        await choose('Project', 'Ops Tooling')
        fireEvent.click(screen.getByRole('button', { name: 'Create task' }))

        await waitFor(() => expect(onSaved).toHaveBeenCalled())
        expect(api.createWorkTask).toHaveBeenCalledWith(expect.objectContaining({ departmentId: 2, assigneeIds: ['u-hana'] }))
    })

    it('has no Status field when creating', () => {
        renderDialog()
        expect(screen.queryByRole('combobox', { name: /^Status/ })).toBeNull()
    })

    it('saves a status changed while editing, after the details', async () => {
        const task = {
            id: 7, title: 'Chase notes', description: null, departmentId: 1, departmentName: 'Sales',
            projectId: 10, projectName: 'CRM Rollout', projectCode: 'CRM', projectColorKey: 'p1',
            assignees: [{ userId: 'u-sam', displayName: 'Sam Sales' }], createdById: 'me', createdByName: 'Me',
            dueDate: null, targetHours: null, loggedHours: 0, priority: 'Normal' as const, status: 'ToDo' as const,
            createdAtUtc: '2026-09-01T08:00:00', updatedAtUtc: '2026-09-01T08:00:00', completedAtUtc: null,
            canEdit: true, canChangeStatus: true,
        }
        const order: string[] = []
        api.updateWorkTask.mockImplementation(async () => { order.push('details'); return task })
        api.updateWorkTaskStatus.mockImplementation(async () => { order.push('status'); return task })
        const onSaved = vi.fn()
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        render(
            <QueryClientProvider client={queryClient}>
                <TaskDialog open task={task} onClose={vi.fn()} onSaved={onSaved} />
            </QueryClientProvider>,
        )

        await choose('Status', 'Done')
        fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

        await waitFor(() => expect(onSaved).toHaveBeenCalled())
        expect(api.updateWorkTaskStatus).toHaveBeenCalledWith(7, 'Done')
        expect(order).toEqual(['details', 'status'])
    })

    // Confirm, Send back (which needs a reason) and Withdraw live on the card; a status
    // picked here would save the edit and then be refused.
    it('leaves the status of a task waiting for confirmation to the card', async () => {
        const task = {
            id: 7, title: 'Chase notes', description: null, departmentId: 1, departmentName: 'Sales',
            projectId: 10, projectName: 'CRM Rollout', projectCode: 'CRM', projectColorKey: 'p1',
            assignees: [{ userId: 'u-sam', displayName: 'Sam Sales' }], createdById: 'me', createdByName: 'Me',
            dueDate: null, targetHours: null, loggedHours: 0, priority: 'Normal' as const, status: 'AwaitingConfirmation' as const,
            createdAtUtc: '2026-09-01T08:00:00', updatedAtUtc: '2026-09-01T08:00:00', completedAtUtc: null,
            canEdit: true, canChangeStatus: true, canConfirm: true,
        }
        api.updateWorkTask.mockResolvedValue(task)
        const onSaved = vi.fn()
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        render(
            <QueryClientProvider client={queryClient}>
                <TaskDialog open task={task} onClose={vi.fn()} onSaved={onSaved} />
            </QueryClientProvider>,
        )

        expect(screen.getByRole('combobox', { name: /^Status/ })).toHaveAttribute('aria-disabled', 'true')
        expect(screen.getByText(/Confirm it or send it back from its card/)).toBeInTheDocument()
        // The settings land a tick after the dialog opens; until then the defaults ask for a due date.
        await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled())
        fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

        await waitFor(() => expect(onSaved).toHaveBeenCalled())
        expect(api.updateWorkTaskStatus).not.toHaveBeenCalled()
    })

    it('sends the target hours typed in, and offers no target weeks beside the due date', async () => {
        api.createWorkTask.mockResolvedValue({} as never)
        const { onSaved } = renderDialog()
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Chase notes' } })
        await choose('Department', 'Sales')
        await choose('Project', 'CRM Rollout')
        await choose('Assignees', 'Sam Sales')
        fireEvent.change(screen.getByRole('spinbutton', { name: /Target hours/ }), { target: { value: '40' } })
        expect(screen.queryByRole('spinbutton', { name: /Target weeks/ })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Create task' }))

        await waitFor(() => expect(onSaved).toHaveBeenCalled())
        expect(api.createWorkTask).toHaveBeenCalledWith(expect.objectContaining({ targetHours: 40 }))
    })

    it('holds Save on a target out of range', async () => {
        renderDialog()
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Chase notes' } })
        await choose('Department', 'Sales')
        await choose('Project', 'CRM Rollout')
        await choose('Assignees', 'Sam Sales')
        fireEvent.change(screen.getByRole('spinbutton', { name: /Target hours/ }), { target: { value: '0' } })

        expect(screen.getByRole('button', { name: 'Create task' })).toBeDisabled()
    })

    it('takes an HR Administrator off a task being edited, since HR is never assigned', async () => {
        const task = {
            id: 8, title: 'Old task', description: null, departmentId: 1, departmentName: 'Sales',
            projectId: 10, projectName: 'CRM Rollout', projectCode: 'CRM', projectColorKey: 'p1',
            assignees: [
                { userId: 'u-sam', displayName: 'Sam Sales', isHrAdministrator: false },
                { userId: 'u-hr', displayName: 'Hana HR', isHrAdministrator: true },
            ],
            createdById: 'me', createdByName: 'Me', dueDate: null, targetHours: null, loggedHours: 0,
            priority: 'Normal' as const, status: 'ToDo' as const,
            createdAtUtc: '2026-09-01T08:00:00', updatedAtUtc: '2026-09-01T08:00:00', completedAtUtc: null,
            canEdit: true, canChangeStatus: true,
        }
        api.updateWorkTask.mockResolvedValue(task)
        const onSaved = vi.fn()
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        render(
            <QueryClientProvider client={queryClient}>
                <TaskDialog open task={task} onClose={vi.fn()} onSaved={onSaved} />
            </QueryClientProvider>,
        )

        const assignees = screen.getByRole('combobox', { name: /^Assignees/ })
        await waitFor(() => expect(within(assignees).getByText('Sam Sales')).toBeInTheDocument())
        expect(within(assignees).queryByText('Hana HR')).toBeNull()

        // The settings land a tick after the dialog opens; until then the defaults ask for a due date.
        await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled())
        fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
        await waitFor(() => expect(onSaved).toHaveBeenCalled())
        expect(api.updateWorkTask).toHaveBeenCalledWith(8, expect.objectContaining({ assigneeIds: ['u-sam'] }))
    })

    it('reopens a task with its stored approval days, the target locked to them', async () => {
        const task = {
            id: 9, title: 'Planned task', description: null, departmentId: 1, departmentName: 'Sales',
            projectId: 10, projectName: 'CRM Rollout', projectCode: 'CRM', projectColorKey: 'p1',
            assignees: [{ userId: 'u-sam', displayName: 'Sam Sales', isHrAdministrator: false }],
            createdById: 'me', createdByName: 'Me', dueDate: null, targetHours: 24, approvalDays: 3, loggedHours: 0,
            priority: 'Normal' as const, status: 'ToDo' as const,
            createdAtUtc: '2026-09-01T08:00:00', updatedAtUtc: '2026-09-01T08:00:00', completedAtUtc: null,
            canEdit: true, canChangeStatus: true,
        }
        api.updateWorkTask.mockResolvedValue(task)
        const onSaved = vi.fn()
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        render(
            <QueryClientProvider client={queryClient}>
                <TaskDialog open task={task} onClose={vi.fn()} onSaved={onSaved} />
            </QueryClientProvider>,
        )

        expect(screen.getByRole('spinbutton', { name: /^Approval days/ })).toHaveValue(3)
        const hours = screen.getByRole('spinbutton', { name: /^Target hours/ })
        await waitFor(() => expect(hours).toHaveAttribute('readonly'))
        expect(hours).toHaveValue(24)

        await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled())
        fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
        await waitFor(() => expect(onSaved).toHaveBeenCalled())
        expect(api.updateWorkTask).toHaveBeenCalledWith(9, expect.objectContaining({ approvalDays: 3, targetHours: 24 }))
    })

    it('requires target hours by default but not a due date, and says why', async () => {
        api.getWorkTaskSettings.mockResolvedValue(DEFAULT_TASK_SETTINGS)
        renderDialog()
        fireEvent.change(screen.getByRole('textbox', { name: /^Title/ }), { target: { value: 'Chase notes' } })
        await choose('Department', 'Sales')
        await choose('Project', 'CRM Rollout')

        expect(await screen.findByText('Target hours are required.')).toBeInTheDocument()
        expect(screen.queryByText('Due date is required.')).toBeNull()
        expect(screen.getByRole('button', { name: 'Create task' })).toBeDisabled()

        fireEvent.change(screen.getByRole('spinbutton', { name: /^Target hours/ }), { target: { value: '12' } })
        expect(screen.getByRole('button', { name: 'Create task' })).toBeEnabled()
    })

    it('leaves hidden fields off the form', async () => {
        api.getWorkTaskSettings.mockResolvedValue({
            ...DEFAULT_TASK_SETTINGS,
            descriptionRequirement: 'Hidden', dueDateRequirement: 'Hidden', targetHoursRequirement: 'Hidden',
            attachmentsRequirement: 'Hidden', showPriority: false,
        })
        renderDialog()

        await screen.findByLabelText(/Title/)
        await waitFor(() => expect(screen.queryByLabelText(/Description/)).toBeNull())
        expect(screen.queryByLabelText(/Due date/)).toBeNull()
        expect(screen.queryByLabelText(/Target hours/)).toBeNull()
        expect(screen.queryByText('Attachments')).toBeNull()
        expect(screen.queryByLabelText(/Priority/)).toBeNull()
    })

    it('lets an optional project be left out and sends null', async () => {
        api.getWorkTaskSettings.mockResolvedValue({ ...DATES_OPTIONAL, projectRequirement: 'Optional' })
        api.createWorkTask.mockResolvedValue({} as never)
        const { onSaved } = renderDialog()
        fireEvent.change(await screen.findByRole('textbox', { name: /^Title/ }), { target: { value: 'No project' } })
        await choose('Department', 'Sales')
        fireEvent.click(screen.getByRole('button', { name: 'Create task' }))

        await waitFor(() => expect(onSaved).toHaveBeenCalled())
        expect(api.createWorkTask).toHaveBeenCalledWith(expect.objectContaining({ projectId: null }))
    })

    it("falls back to today's rules when the settings cannot be read", async () => {
        api.getWorkTaskSettings.mockRejectedValue(new Error('404'))
        renderDialog()

        expect(await screen.findByLabelText(/Description/)).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Create task' })).toBeDisabled() // project still required
    })
})
