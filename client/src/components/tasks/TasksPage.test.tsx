import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkTask } from '../../lib/types'
import { DEFAULT_TASK_SETTINGS } from '../../lib/task-settings'
import TasksPage from './TasksPage'

vi.mock('../../lib/api', () => ({
    getWorkTasks: vi.fn(),
    getWorkTaskDepartments: vi.fn(),
    getWorkTaskAssignees: vi.fn(),
    getWorkTaskProjects: vi.fn(),
    createWorkTask: vi.fn(),
    updateWorkTask: vi.fn(),
    updateWorkTaskStatus: vi.fn(),
    deleteWorkTask: vi.fn(),
    logTaskTime: vi.fn(),
    getIdleTaskPeople: vi.fn(),
    getWorkTaskSettings: vi.fn(),
    WORK_TASK_SETTINGS_KEY: ['work-tasks', 'settings'],
}))
vi.mock('../../lib/mobx')
vi.mock('../ui/SweetAlert', () => ({ default: { fire: vi.fn() } }))

const api = vi.mocked(await import('../../lib/api'))
const mobx = vi.mocked(await import('../../lib/mobx'))
const sweetAlert = vi.mocked((await import('../ui/SweetAlert')).default)

const base: WorkTask = {
    id: 1, title: 'Mine to do', description: null, departmentId: 1, departmentName: 'Sales',
    projectId: 10, projectName: 'CRM Rollout', projectCode: 'CRM', projectColorKey: 'p1',
    assignees: [{ userId: 'me', displayName: 'Me' }], createdById: 'boss', createdByName: 'Boss',
    dueDate: '2020-01-01', targetHours: 40, loggedHours: 0, priority: 'High', status: 'ToDo',
    createdAtUtc: '2026-09-01T08:00:00', updatedAtUtc: '2026-09-01T08:00:00', completedAtUtc: null,
    canEdit: false, canChangeStatus: true,
}
const TASKS: WorkTask[] = [
    base,
    { ...base, id: 2, title: 'I asked for this', assignees: [{ userId: 'x', displayName: 'Xena' }, { userId: 'z', displayName: 'Zoe' }], createdById: 'me', createdByName: 'Me', dueDate: null, targetHours: null, canEdit: true },
    { ...base, id: 3, title: "Someone else's", assignees: [{ userId: 'x', displayName: 'Xena' }], createdById: 'y', createdByName: 'Yan', dueDate: null, canEdit: false, canChangeStatus: false },
]

const navigateToNewTimesheet = vi.fn()

function renderPage(roles: string[] = ['Manager']) {
    mobx.useStore.mockReturnValue({ authStore: { user: { id: 'me', roles } }, uiStore: { navigateToNewTimesheet } } as never)
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
        <MemoryRouter initialEntries={['/approved-projects']}>
            <QueryClientProvider client={queryClient}>
                <TasksPage />
            </QueryClientProvider>
        </MemoryRouter>,
    )
}

const cards = () => screen.findAllByTestId('task-card')
const cardFor = async (title: string) => (await cards()).find((c) => within(c).queryByText(title))!

beforeEach(() => {
    vi.clearAllMocks()
    // The layout and the folded groups are remembered per viewer.
    window.localStorage.clear()
    api.getWorkTasks.mockResolvedValue(TASKS)
    api.getWorkTaskDepartments.mockResolvedValue([{ id: 1, name: 'Sales' }])
    api.getIdleTaskPeople.mockResolvedValue([])
    api.getWorkTaskSettings.mockResolvedValue(DEFAULT_TASK_SETTINGS)
})

describe('TasksPage', () => {
    it("splits a Manager's tasks into their own work, what they handed out, and the rest, with no view picker", async () => {
        renderPage()
        expect(await cards()).toHaveLength(3)
        expect(screen.queryByRole('combobox', { name: 'View' })).toBeNull()

        const assigned = screen.getByRole('region', { name: 'Assigned to you' })
        const created = screen.getByRole('region', { name: 'Created by you' })
        const others = screen.getByRole('region', { name: 'Others in your departments' })
        expect(within(assigned).getAllByTestId('task-card')).toHaveLength(1)
        expect(within(assigned).getByText('Mine to do')).toBeInTheDocument()
        expect(within(created).getByText('I asked for this')).toBeInTheDocument()
        expect(within(created).getByText('Create a new project')).toBeInTheDocument()
        expect(within(others).getByText("Someone else's")).toBeInTheDocument()
        expect(assigned.compareDocumentPosition(created) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        expect(created.compareDocumentPosition(others) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    it("files a Manager's task on their own plate under Assigned to you, even when they created it", async () => {
        api.getWorkTasks.mockResolvedValue([{ ...base, id: 9, title: 'Self-assigned', createdById: 'me', createdByName: 'Me', canEdit: true }])
        renderPage()
        await cards()
        expect(within(screen.getByRole('region', { name: 'Assigned to you' })).getByText('Self-assigned')).toBeInTheDocument()
        expect(within(screen.getByRole('region', { name: 'Created by you' })).queryByText('Self-assigned')).toBeNull()
        expect(screen.queryByRole('region', { name: 'Others in your departments' })).toBeNull()
    })

    it('sums the tasks up in the tiles', async () => {
        renderPage()
        await cards()
        const open = screen.getByTestId('stat-open')
        expect(within(open).getByText('3')).toBeInTheDocument()
        expect(within(screen.getByTestId('stat-overdue')).getByText('1')).toBeInTheDocument()
        expect(within(screen.getByTestId('stat-mine')).getByText('1')).toBeInTheDocument()
    })

    it('marks an open task past its due date as overdue', async () => {
        renderPage()
        const card = await cardFor('Mine to do')
        expect(within(card).getByText(/Overdue by \d+ days/)).toBeInTheDocument()
    })

    it('keeps the card to a summary and opens the whole task, files to download, on a click', async () => {
        const long = 'Line one of the brief.\nLine two.\nLine three, which the card never shows in full.'
        api.getWorkTasks.mockResolvedValue([{
            ...base, description: long,
            attachments: [{
                id: 5, fileName: 'brief.pdf', contentType: 'application/pdf', sizeBytes: 2048, url: '/api/files/f1',
                uploadedByName: 'Boss', createdAtUtc: '2026-09-01T08:00:00', canRemove: false,
            }],
        }])
        renderPage()
        const card = await cardFor('Mine to do')

        // The card names the files but lists none of them.
        expect(within(card).getByText(/1 attachment/)).toBeInTheDocument()
        expect(within(card).queryByRole('link', { name: 'brief.pdf' })).toBeNull()

        fireEvent.click(card)
        const dialog = await screen.findByRole('dialog')
        expect(within(dialog).getByText((_, el) => el?.textContent === long && el.children.length === 0)).toBeInTheDocument()
        expect(within(dialog).getByRole('link', { name: 'Download brief.pdf' })).toHaveAttribute('download', 'brief.pdf')
        expect(within(dialog).getByRole('link', { name: 'brief.pdf' })).toHaveAttribute('href', '/api/files/f1')
        // Somebody else's task: nothing to attach, and no Edit.
        expect(within(dialog).queryByRole('button', { name: /Attach files/ })).toBeNull()
        expect(within(dialog).queryByRole('button', { name: 'Edit task' })).toBeNull()
    })

    it('lists for a manager who is not working on a task, following the department filter', async () => {
        api.getWorkTaskDepartments.mockResolvedValue([{ id: 1, name: 'Sales' }, { id: 2, name: 'Ops' }])
        api.getIdleTaskPeople.mockResolvedValue([
            { userId: 'a', displayName: 'Ann Idle', isManager: false, departmentIds: [1], departmentNames: ['Sales'], toDoCount: 0 },
            { userId: 'b', displayName: 'Ben Waiting', isManager: true, departmentIds: [2], departmentNames: ['Ops'], toDoCount: 2 },
        ])
        renderPage()

        const panel = await screen.findByRole('region', { name: 'Not working on an approved project' })
        expect(within(panel).getByTestId('idle-count')).toHaveTextContent('2')
        expect(within(panel).getByText('No approved projects')).toBeInTheDocument()
        expect(within(panel).getByText('2 to do, none started')).toBeInTheDocument()

        fireEvent.change(await screen.findByRole('combobox', { name: 'Department filter' }), { target: { value: '2' } })
        expect(within(panel).queryByText('Ann Idle')).toBeNull()
        expect(within(panel).getByText('Ben Waiting')).toBeInTheDocument()
    })

    it('shows an Employee no idle-people panel', async () => {
        renderPage(['Employee'])
        await cards()
        expect(screen.queryByRole('region', { name: 'Not working on an approved project' })).toBeNull()
        expect(api.getIdleTaskPeople).not.toHaveBeenCalled()
    })

    it('does not open the details for a click on the status controls', async () => {
        renderPage()
        const card = await cardFor('Mine to do')
        fireEvent.click(within(card).getByRole('button', { name: /Start/ }))
        expect(screen.queryByRole('dialog')).toBeNull()
    })

    it("shows the project's name on the card, not its code", async () => {
        renderPage()
        const card = await cardFor('Mine to do')
        expect(within(card).queryByText('CRM')).toBeNull()
        expect(within(card).getByText('CRM Rollout')).toBeInTheDocument()
    })

    it('shows every assignee as an avatar with their name on hover', async () => {
        renderPage()
        await cards()

        const card = await cardFor('I asked for this')
        expect(within(card).getByTitle('Xena')).toBeInTheDocument()
        expect(within(card).getByTitle('Zoe')).toBeInTheDocument()
        expect(within(card).getByText('2')).toBeInTheDocument()
    })

    it('offers Edit and Delete only on tasks the viewer may manage, and locks status for bystanders', async () => {
        renderPage()
        await cards()

        const mine = await cardFor('I asked for this')
        expect(within(mine).getByRole('button', { name: /Edit/ })).toBeInTheDocument()
        expect(within(await cardFor('Mine to do')).queryByRole('button', { name: /Edit/ })).toBeNull()
        const bystander = await cardFor("Someone else's")
        expect(within(bystander).queryByRole('button', { name: /Start/ })).toBeNull()
        expect(within(bystander).queryByRole('button', { name: /Status/ })).toBeNull()
    })

    it('narrows the grid with the search box', async () => {
        renderPage()
        await cards()
        fireEvent.change(screen.getByPlaceholderText('Search tasks…'), { target: { value: 'someone' } })

        await waitFor(async () => expect(await cards()).toHaveLength(1))
        expect(screen.getByText("Someone else's")).toBeInTheDocument()
    })

    it('asks before deleting, then deletes', async () => {
        sweetAlert.fire.mockResolvedValue({ isConfirmed: true } as never)
        api.deleteWorkTask.mockResolvedValue(undefined)
        renderPage()
        await cards()

        fireEvent.click(within(await cardFor('I asked for this')).getByRole('button', { name: /Delete/ }))

        await waitFor(() => expect(api.deleteWorkTask).toHaveBeenCalledWith(2))
        expect(sweetAlert.fire).toHaveBeenCalledWith(expect.objectContaining({ title: 'Delete "I asked for this"?' }))
    })

    it('says so when nothing is assigned to a Manager', async () => {
        api.getWorkTasks.mockResolvedValue([])
        renderPage()
        expect(await screen.findByText('Nothing assigned to you.')).toBeInTheDocument()
    })

    it('moves a task on with its next-step button', async () => {
        api.updateWorkTaskStatus.mockResolvedValue({} as never)
        renderPage()
        const card = await cardFor('Mine to do')

        fireEvent.click(within(card).getByRole('button', { name: /Start/ }))

        await waitFor(() => expect(api.updateWorkTaskStatus).toHaveBeenCalledWith(1, 'InProgress'))
    })

    it('offers every status from the Status menu, marking the current one', async () => {
        api.updateWorkTaskStatus.mockResolvedValue({} as never)
        renderPage()
        const card = await cardFor('Mine to do')

        fireEvent.click(within(card).getByRole('button', { name: /Status/ }))
        const menu = await screen.findByRole('menu')
        expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent?.replace('✓', ''))).toEqual(['To do', 'In progress', 'Done', 'Cancelled'])
        expect(within(menu).getByRole('menuitem', { name: 'To do' })).toHaveAttribute('aria-current', 'true')

        fireEvent.click(within(menu).getByRole('menuitem', { name: 'Cancelled' }))
        await waitFor(() => expect(api.updateWorkTaskStatus).toHaveBeenCalledWith(1, 'Cancelled'))
    })

    it('quotes the target on the card, and says when there is none', async () => {
        renderPage()
        const planned = await cardFor('Mine to do')
        expect(within(planned).getByText('40h')).toBeInTheDocument()
        expect(within(planned).getByText('0h logged · 40h left')).toBeInTheDocument()

        const unplanned = await cardFor('I asked for this')
        expect(within(unplanned).getByText('no target set')).toBeInTheDocument()
    })

    it('shows the department to a Manager', async () => {
        renderPage()
        expect(within(await cardFor('Mine to do')).getByText('Sales')).toBeInTheDocument()
    })

    it('hides the department chip from an Employee, whose tasks are all in one', async () => {
        renderPage(['Employee'])
        expect(within(await cardFor('Mine to do')).queryByText('Sales')).toBeNull()
    })

    it('shows a priority chip only when the priority is not Normal', async () => {
        api.getWorkTasks.mockResolvedValue([base, { ...base, id: 5, title: 'Ordinary', priority: 'Normal' }, { ...base, id: 6, title: 'Minor', priority: 'Low' }])
        renderPage()
        expect(within(await cardFor('Mine to do')).getByText('High priority')).toBeInTheDocument()
        expect(within(await cardFor('Ordinary')).queryByText(/priority/)).toBeNull()
        expect(within(await cardFor('Minor')).getByText('Low priority')).toBeInTheDocument()
    })

    it('drops "Created by" from the card but keeps "Completed" on a finished task', async () => {
        api.getWorkTasks.mockResolvedValue([base, { ...base, id: 7, title: 'Finished', status: 'Done', completedAtUtc: '2026-09-15T08:00:00' }])
        renderPage()
        await cards()
        fireEvent.change(screen.getByRole('combobox', { name: 'Status filter' }), { target: { value: 'any' } })

        const open = await cardFor('Mine to do')
        expect(within(open).queryByText('Created')).toBeNull()
        expect(within(open).queryByText(/by Boss/)).toBeNull()
        expect(within(open).getByText('Due')).toBeInTheDocument()

        const finished = await cardFor('Finished')
        expect(within(finished).getByText('Completed')).toBeInTheDocument()
        expect(within(finished).queryByText('Created')).toBeNull()
    })

    it('draws no facts strip when there is no fact to show', async () => {
        api.getWorkTaskSettings.mockResolvedValue({ ...DEFAULT_TASK_SETTINGS, dueDateRequirement: 'Hidden', targetHoursRequirement: 'Hidden' })
        renderPage()
        const card = await cardFor('Mine to do')
        expect(within(card).queryByTestId('task-facts')).toBeNull()
    })

    // An Employee no longer reaches this page (TASK_ROLES); were they to, it offers no New project.
    it('gives an Employee their tasks to work, with no views to pick between', async () => {
        api.getWorkTasks.mockResolvedValue([base, { ...base, id: 4, title: 'My own', createdById: 'me', createdByName: 'Me', canEdit: true }])
        renderPage(['Employee'])

        const card = await cardFor('Mine to do')
        expect(within(card).getByRole('button', { name: /Start/ })).toBeInTheDocument()
        expect(within(card).queryByRole('button', { name: /Edit/ })).toBeNull()
        expect(within(await cardFor('My own')).getByRole('button', { name: /Edit/ })).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: /New project/ })).toBeNull()
        expect(screen.queryByRole('combobox', { name: 'View' })).toBeNull()
    })

    it("puts the work handed to an Employee first and their own tasks apart underneath", async () => {
        api.getWorkTasks.mockResolvedValue([base, { ...base, id: 4, title: 'My own', createdById: 'me', createdByName: 'Me', canEdit: true }])
        renderPage(['Employee'])

        const handed = await screen.findByRole('region', { name: 'From your manager & HR' })
        const own = screen.getByRole('region', { name: 'My own tasks' })
        expect(within(handed).getByText('Mine to do')).toBeInTheDocument()
        expect(within(handed).queryByText('My own')).toBeNull()
        expect(within(own).getByText('My own')).toBeInTheDocument()
        expect(within(own).getByText('Add a task of your own')).toBeInTheDocument()
        expect(handed.compareDocumentPosition(own) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        // Both tasks inherit base's 2020 due date, so both are overdue.
        expect(screen.getByTestId('stat-summary')).toHaveTextContent('2 open · 2 overdue')
        expect(screen.queryByTestId('stat-mine')).toBeNull()
    })

    it('gives an Employee one summary line instead of the tiles, and no layout toggle', async () => {
        renderPage(['Employee'])
        await cards()
        expect(screen.queryByTestId('stat-open')).toBeNull()
        expect(screen.queryByTestId('stat-overdue')).toBeNull()
        expect(screen.queryByTestId('stat-done')).toBeNull()
        expect(screen.queryByRole('group', { name: 'Layout' })).toBeNull()
        expect(screen.getByTestId('stat-summary')).toBeInTheDocument()
    })

    it("counts an Employee's own Done awaiting confirmation in the summary line", async () => {
        api.getWorkTasks.mockResolvedValue([{ ...base, dueDate: null, status: 'AwaitingConfirmation' }])
        renderPage(['Employee'])
        await cards()
        expect(screen.getByTestId('stat-summary')).toHaveTextContent('1 open · 1 waiting for confirmation')
    })

    it('tells an Employee with nothing open so', async () => {
        api.getWorkTasks.mockResolvedValue([{ ...base, status: 'Done', completedAtUtc: '2026-09-15T08:00:00' }])
        renderPage(['Employee'])
        await screen.findByTestId('stat-summary')
        expect(screen.getByTestId('stat-summary')).toHaveTextContent('No open tasks')
    })

    it('keeps the tiles and the layout toggle for a Manager', async () => {
        renderPage()
        await cards()
        expect(screen.getByTestId('stat-open')).toBeInTheDocument()
        expect(screen.getByRole('group', { name: 'Layout' })).toBeInTheDocument()
        expect(screen.queryByTestId('stat-summary')).toBeNull()
    })

    it('shows an HR Administrator everything in their departments with no view picker, and filters by department', async () => {
        renderPage(['HR Administrator'])
        expect(await cards()).toHaveLength(3)

        expect(screen.queryByRole('combobox', { name: 'View' })).toBeNull()
        expect(screen.queryByTestId('stat-mine')).toBeNull()
        const created = screen.getByRole('region', { name: 'Created by you' })
        const others = screen.getByRole('region', { name: 'Created by others' })
        expect(within(created).getByText('I asked for this')).toBeInTheDocument()
        expect(within(others).getByText('Mine to do')).toBeInTheDocument()
        expect(within(others).getByText("Someone else's")).toBeInTheDocument()
        expect(screen.queryByRole('region', { name: 'Assigned to you' })).toBeNull()

        const department = await screen.findByRole('combobox', { name: 'Department filter' })
        expect(within(department).getByRole('option', { name: 'Sales' })).toBeInTheDocument()
    })

    it('offers an HR Administrator a CSV of the tasks the filters show, and nobody else', async () => {
        URL.createObjectURL = vi.fn(() => 'blob:tasks')
        URL.revokeObjectURL = vi.fn()
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
        renderPage(['HR Administrator'])
        await cards()
        fireEvent.change(screen.getByPlaceholderText('Search tasks…'), { target: { value: 'asked' } })

        fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }))

        expect(click).toHaveBeenCalled()
        const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob
        const lines = (await new Promise<string>((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result as string); r.readAsText(blob) })).replace('\uFEFF', '').split('\r\n')
        expect(lines).toHaveLength(2)
        expect(lines[1]).toMatch(/^I asked for this,/)
        click.mockRestore()
    })

    it('gives a Manager no CSV export', async () => {
        renderPage(['Manager'])
        await cards()
        expect(screen.queryByRole('button', { name: /Export CSV/ })).toBeNull()
    })
})

describe('target progress', () => {
    it('shows the hours logged and left against the target, and how far over', async () => {
        api.getWorkTasks.mockResolvedValue([
            { ...base, id: 11, title: 'on track', targetHours: 24, loggedHours: 8 },
            { ...base, id: 12, title: 'overrun', targetHours: 10, loggedHours: 14 },
        ])
        renderPage()
        expect(within(await cardFor('on track')).getByText('8h logged · 16h left')).toBeInTheDocument()
        expect(within(await cardFor('overrun')).getByText('4h over')).toBeInTheDocument()
    })
})

describe('TasksPage confirmation', () => {
    it('gives a reviewer Confirm and Send back on a waiting task', async () => {
        api.updateWorkTaskStatus.mockResolvedValue({} as never)
        api.getWorkTasks.mockResolvedValue([{ ...TASKS[1], status: 'AwaitingConfirmation', canConfirm: true }])
        renderPage()
        const card = await cardFor('I asked for this')

        fireEvent.click(within(card).getByRole('button', { name: /Confirm/ }))
        await waitFor(() => expect(api.updateWorkTaskStatus).toHaveBeenCalledWith(2, 'Done'))
    })

    it('asks the reviewer why before sending a task back', async () => {
        api.updateWorkTaskStatus.mockResolvedValue({} as never)
        api.getWorkTasks.mockResolvedValue([{ ...TASKS[1], status: 'AwaitingConfirmation', canConfirm: true }])
        renderPage()
        const card = await cardFor('I asked for this')

        fireEvent.click(within(card).getByRole('button', { name: /Send back/ }))
        const dialog = await screen.findByRole('dialog')
        const send = within(dialog).getByRole('button', { name: 'Send back' })
        expect(send).toBeDisabled()
        fireEvent.change(within(dialog).getByRole('textbox', { name: /Reason/ }), { target: { value: '   ' } })
        expect(send).toBeDisabled()
        fireEvent.change(within(dialog).getByRole('textbox', { name: /Reason/ }), { target: { value: 'Totals are off' } })
        fireEvent.click(send)

        await waitFor(() => expect(api.updateWorkTaskStatus).toHaveBeenCalledWith(2, 'InProgress', 'Totals are off'))
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    })

    it('tells the assignee who will confirm, and lets them withdraw', async () => {
        api.updateWorkTaskStatus.mockResolvedValue({} as never)
        api.getWorkTasks.mockResolvedValue([{ ...base, status: 'AwaitingConfirmation', canConfirm: false }])
        renderPage()
        const card = await cardFor('Mine to do')

        expect(within(card).getByText('Waiting for Boss to confirm')).toBeInTheDocument()
        expect(within(card).queryByRole('button', { name: /Confirm/ })).not.toBeInTheDocument()
        fireEvent.click(within(card).getByRole('button', { name: /Withdraw/ }))
        await waitFor(() => expect(api.updateWorkTaskStatus).toHaveBeenCalledWith(1, 'InProgress'))
    })

    it('shows why a task was sent back', async () => {
        api.getWorkTasks.mockResolvedValue([{ ...base, status: 'InProgress', sentBackReason: 'Totals are off' }])
        renderPage()
        expect(within(await cardFor('Mine to do')).getByText('Sent back: Totals are off')).toBeInTheDocument()
    })

    it('counts the tasks waiting for my confirmation in a tile', async () => {
        api.getWorkTasks.mockResolvedValue([{ ...TASKS[1], status: 'AwaitingConfirmation', canConfirm: true }])
        renderPage()
        expect(within(await screen.findByTestId('stat-confirm')).getByText('1')).toBeInTheDocument()
    })
})

describe('TasksPage task settings', () => {
    it('holds Done on a card until a required file is attached', async () => {
        api.getWorkTaskSettings.mockResolvedValue({ ...DEFAULT_TASK_SETTINGS, attachmentsRequirement: 'Required' })
        api.getWorkTasks.mockResolvedValue([{ ...base, status: 'InProgress', attachments: [] }])
        renderPage()

        const card = await cardFor('Mine to do')
        expect(within(card).getByText('File needed before Done')).toBeInTheDocument()
        expect(within(card).getByRole('button', { name: /Mark done/ })).toBeDisabled()
    })

    it('holds Confirm on a waiting task with no file when one is required', async () => {
        api.getWorkTaskSettings.mockResolvedValue({ ...DEFAULT_TASK_SETTINGS, attachmentsRequirement: 'Required' })
        api.getWorkTasks.mockResolvedValue([{ ...TASKS[1], status: 'AwaitingConfirmation', canConfirm: true, attachments: [] }])
        renderPage()

        const card = await cardFor('I asked for this')
        expect(within(card).getByRole('button', { name: /Confirm/ })).toBeDisabled()
    })

    it('drops the To Confirm tile when confirmation is off', async () => {
        api.getWorkTaskSettings.mockResolvedValue({ ...DEFAULT_TASK_SETTINGS, requireCompletionConfirmation: false })
        renderPage()

        await screen.findByTestId('stat-open')
        expect(screen.queryByTestId('stat-confirm')).toBeNull()
    })

    it('hides the priority chip and filter when priority is hidden', async () => {
        api.getWorkTaskSettings.mockResolvedValue({ ...DEFAULT_TASK_SETTINGS, showPriority: false })
        renderPage()

        const card = await cardFor('Mine to do')
        expect(within(card).queryByText('High priority')).toBeNull()
        expect(screen.queryByRole('combobox', { name: 'Priority filter' })).toBeNull()
    })

    it('ignores an active priority filter once priority is hidden, instead of leaving it stuck', async () => {
        api.getWorkTasks.mockResolvedValue([
            { ...base, id: 21, title: 'high one', priority: 'High' },
            { ...base, id: 22, title: 'low one', priority: 'Low' },
        ])
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        mobx.useStore.mockReturnValue({ authStore: { user: { id: 'me', roles: ['Manager'] } }, uiStore: { navigateToNewTimesheet } } as never)
        render(
            <MemoryRouter initialEntries={['/approved-projects']}>
                <QueryClientProvider client={queryClient}>
                    <TasksPage />
                </QueryClientProvider>
            </MemoryRouter>,
        )
        await cards()
        fireEvent.change(screen.getByRole('combobox', { name: 'Priority filter' }), { target: { value: 'High' } })
        await waitFor(async () => expect(await cards()).toHaveLength(1))

        api.getWorkTaskSettings.mockResolvedValue({ ...DEFAULT_TASK_SETTINGS, showPriority: false })
        await queryClient.invalidateQueries({ queryKey: ['work-tasks', 'settings'] })

        await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Priority filter' })).toBeNull())
        expect(await cards()).toHaveLength(2)
    })

    it('shows no Overdue tile and marks nothing overdue when Due date is hidden', async () => {
        api.getWorkTaskSettings.mockResolvedValue({ ...DEFAULT_TASK_SETTINGS, dueDateRequirement: 'Hidden' })
        renderPage()

        const card = await cardFor('Mine to do')
        expect(within(card).queryByText(/Overdue by \d+ days/)).toBeNull()
        expect(screen.queryByTestId('stat-overdue')).toBeNull()
    })
})

describe('TasksPage layouts', () => {
    it('shows an empty group as one line with a way to fill it, below the groups with work in them', async () => {
        const hr = ['HR Administrator']
        api.getWorkTasks.mockResolvedValue([TASKS[0], TASKS[2]])
        renderPage(hr)

        const created = await screen.findByRole('region', { name: 'Created by you' })
        expect(within(created).getByText("You haven't handed out a task yet.")).toBeInTheDocument()
        expect(within(created).queryAllByTestId('task-card')).toHaveLength(0)
        expect(within(created).getByRole('button', { name: /Create a new project/ })).toBeInTheDocument()

        const regions = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))
        expect(regions.indexOf('Created by others')).toBeLessThan(regions.indexOf('Created by you'))
    })

    it('folds a group away from its header, and remembers it', async () => {
        renderPage()
        const created = await screen.findByRole('region', { name: 'Created by you' })
        const header = within(created).getByRole('button', { name: /Created by you/ })
        expect(header).toHaveAttribute('aria-expanded', 'true')

        fireEvent.click(header)
        expect(header).toHaveAttribute('aria-expanded', 'false')
        expect(within(created).queryByText('I asked for this')).toBeNull()
        expect(JSON.parse(window.localStorage.getItem('tasks-collapsed-sections:me')!)).toEqual(['Created by you'])
    })

    it('lays the groups out as rows in the list view, with the same moves', async () => {
        renderPage()
        await cards()
        fireEvent.click(screen.getByRole('button', { name: /List/ }))

        const assigned = screen.getByRole('region', { name: 'Assigned to you' })
        const row = within(assigned).getByTestId('task-row')
        expect(within(row).getByText('Mine to do')).toBeInTheDocument()
        expect(screen.queryAllByTestId('task-card')).toHaveLength(0)
        expect(window.localStorage.getItem('tasks-layout')).toBe('list')

        api.updateWorkTaskStatus.mockResolvedValue(undefined as never)
        fireEvent.click(within(row).getByRole('button', { name: /Start/ }))
        await waitFor(() => expect(api.updateWorkTaskStatus).toHaveBeenCalledWith(1, 'InProgress'))
    })

    it('offers no "Awaiting confirmation" pick in the status filter', async () => {
        renderPage()
        await cards()
        const options = within(screen.getByRole('combobox', { name: 'Status filter' })).getAllByRole('option').map((o) => o.textContent)
        expect(options).toEqual(['Open', 'To do', 'In progress', 'Done', 'Cancelled', 'Everything'])
    })

    it('lays every task out by status on the board, one column per open status', async () => {
        api.getWorkTasks.mockResolvedValue([TASKS[0], { ...TASKS[1], status: 'InProgress' }])
        renderPage()
        await cards()
        fireEvent.click(screen.getByRole('button', { name: /Board/ }))

        const todo = screen.getByRole('region', { name: 'To do' })
        const doing = screen.getByRole('region', { name: 'In progress' })
        expect(within(todo).getByText('Mine to do')).toBeInTheDocument()
        expect(within(doing).getByText('I asked for this')).toBeInTheDocument()
        expect(screen.getByRole('region', { name: 'Awaiting confirmation' })).toBeInTheDocument()
        expect(screen.queryByRole('region', { name: 'Done' })).toBeNull()
        // The board is about where tasks stand, not whose they are.
        expect(screen.queryByRole('region', { name: 'Assigned to you' })).toBeNull()
    })

    it('shows an Employee cards whatever layout the browser remembers, and leaves the memory alone', async () => {
        window.localStorage.setItem('tasks-layout', 'board')
        renderPage(['Employee'])
        expect(await cards()).toHaveLength(3)
        expect(screen.queryByRole('region', { name: 'To do' })).toBeNull()
        expect(screen.getByRole('region', { name: 'From your manager & HR' })).toBeInTheDocument()
        expect(window.localStorage.getItem('tasks-layout')).toBe('board')
    })

    it('keeps the Completed fact, and no Created one, on a finished board card', async () => {
        api.getWorkTasks.mockResolvedValue([TASKS[0], { ...base, id: 8, title: 'Shipped', status: 'Done', completedAtUtc: '2026-09-15T08:00:00' }])
        renderPage()
        await cards()
        fireEvent.change(screen.getByRole('combobox', { name: 'Status filter' }), { target: { value: 'any' } })
        fireEvent.click(screen.getByRole('button', { name: /Board/ }))

        const doneColumn = screen.getByRole('region', { name: 'Done' })
        expect(within(doneColumn).getByText('Shipped')).toBeInTheDocument()
        expect(within(doneColumn).getByText('Completed')).toBeInTheDocument()
        expect(within(doneColumn).queryByText('Created')).toBeNull()
    })
})

describe('TasksPage log time', () => {
    const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })()

    it('offers Log time on a task the viewer is on, and not on one they are not', async () => {
        renderPage(['Employee'])
        expect(within(await cardFor('Mine to do')).getByRole('button', { name: /Log time/ })).toBeInTheDocument()
        expect(within(await cardFor('I asked for this')).queryByRole('button', { name: /Log time/ })).toBeNull()
    })

    it('logs the hours, says where they went, and opens the week from the message', async () => {
        api.logTaskTime.mockResolvedValue({
            task: { ...base, loggedHours: 2 }, timesheetId: 'ts', entryId: 'e', weekStart: '2026-10-19',
            hoursOnEntry: 2, hoursOnDay: 3, timesheetStatus: 'Draft',
        })
        renderPage(['Employee'])
        fireEvent.click(within(await cardFor('Mine to do')).getByRole('button', { name: /Log time/ }))
        fireEvent.change(screen.getByLabelText('Hours'), { target: { value: '2' } })
        fireEvent.change(screen.getByLabelText('Description / Notes'), { target: { value: 'Call' } })
        fireEvent.click(screen.getByRole('button', { name: 'Log' }))

        await waitFor(() => expect(api.logTaskTime).toHaveBeenCalledWith(1, { date: today, hours: 2, notes: 'Call' }))
        expect(await screen.findByText(/2h logged to the week of 19 Oct · 3h on/)).toBeInTheDocument()
        // The card refreshes from the server.
        await waitFor(() => expect(api.getWorkTasks).toHaveBeenCalledTimes(2))

        fireEvent.click(screen.getByRole('button', { name: 'Open timesheet' }))
        expect(navigateToNewTimesheet).toHaveBeenCalledWith('2026-10-19')
    })

    it("shows the server's refusal in the popover and keeps it open", async () => {
        api.logTaskTime.mockRejectedValue(Object.assign(new Error('409'), {
            isAxiosError: true,
            response: { status: 409, data: { message: "This week's timesheet has already been submitted. Open it from Timesheets to change it." } },
        }))
        renderPage(['Employee'])
        fireEvent.click(within(await cardFor('Mine to do')).getByRole('button', { name: /Log time/ }))
        fireEvent.click(screen.getByRole('button', { name: 'Log' }))

        expect(await screen.findByText(/already been submitted/)).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Log' })).toBeInTheDocument()
    })

    it('caps the note at what the server keeps', async () => {
        renderPage(['Employee'])
        fireEvent.click(within(await cardFor('Mine to do')).getByRole('button', { name: /Log time/ }))
        expect(screen.getByLabelText('Description / Notes')).toHaveAttribute('maxLength', '10000')
    })

    it('does not open the details for a click on Log time', async () => {
        renderPage(['Employee'])
        fireEvent.click(within(await cardFor('Mine to do')).getByRole('button', { name: /Log time/ }))
        expect(screen.queryByRole('dialog')).toBeNull()
    })
})
