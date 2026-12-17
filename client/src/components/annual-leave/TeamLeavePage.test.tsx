import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnnualLeave, UserInfo } from '../../lib/types'
import TeamLeavePage from './TeamLeavePage'

// Coverage was readable only by opening a request: the delegate's name lived in
// the view dialog and nowhere else. A manager scanning next week's absences is
// exactly the person who needs to see, without clicking, whether anyone is
// holding the fort.
vi.mock('../../lib/api', () => ({
    getAnnualLeaves: vi.fn(),
    getLeaveStatusHistories: vi.fn(),
    getLeaveTypes: vi.fn(),
    getHolidays: vi.fn(),
    returnLeave: vi.fn(),
    updateLeaveStatus: vi.fn(),
}))

// The download itself is the browser's; the test reads what would be saved.
vi.mock('../../lib/csv', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../lib/csv')>()),
    downloadCsv: vi.fn(),
}))

const api = vi.mocked(await import('../../lib/api'))
const csv = vi.mocked(await import('../../lib/csv'))

const MANAGER: UserInfo = {
    id: 'u-manager',
    displayName: 'Nikos Manager',
    email: 'manager@test.local',
    roles: ['Manager'],
    departmentId: 1,
} as unknown as UserInfo

const BASE_LEAVE = {
    id: 'L-1',
    employeeId: 'u-employee',
    employeeName: 'Maria Ioannou',
    departmentName: 'Engineering',
    leaveTypeId: 1,
    startDate: '2026-03-04',
    endDate: '2026-03-06',
    totalDays: 3,
    // A manager opens on the Pending tab, which is also where coverage is worth
    // seeing: it is part of what they are deciding.
    status: 'Pending',
    reason: 'Family trip',
    delegateId: null,
    delegateName: '',
} as unknown as AnnualLeave

function renderPage() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
        <QueryClientProvider client={client}>
            <TeamLeavePage user={MANAGER} />
        </QueryClientProvider>
    )
}

const HR_ADMIN: UserInfo = { ...MANAGER, id: 'u-hr', displayName: 'Helen HR', roles: ['HR Administrator'] } as unknown as UserInfo

function renderPageAs(user: UserInfo) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
        <QueryClientProvider client={client}>
            <TeamLeavePage user={user} />
        </QueryClientProvider>
    )
}

describe('TeamLeavePage coverage', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        api.getLeaveStatusHistories.mockResolvedValue([])
        api.getLeaveTypes.mockResolvedValue([
            { id: 1, name: 'Annual Leave' },
        ] as never)
    })

    it('names the delegate on the row, without opening the request', async () => {
        api.getAnnualLeaves.mockResolvedValue([
            { ...BASE_LEAVE, delegateId: 'u-delegate', delegateName: 'Andreas Georgiou' },
        ] as never)

        renderPage()

        const row = await screen.findByRole('row', { name: /Maria Ioannou/ })
        expect(within(row).getByText(/Covered by Andreas Georgiou/)).toBeInTheDocument()
    })

    it('says nothing about coverage when nobody was nominated', async () => {
        api.getAnnualLeaves.mockResolvedValue([BASE_LEAVE] as never)

        renderPage()

        await screen.findByRole('row', { name: /Maria Ioannou/ })
        await waitFor(() => {
            expect(screen.queryByText(/Covered by/)).not.toBeInTheDocument()
        })
    })
})

/**
 * The attachment policy gates approval on the server (`AttachmentPolicyRule`),
 * so a request on a Required type with no document yet cannot be approved from
 * here either — the button would only fail on the round trip. It stays visible
 * and disabled, with the reason beside it, until the employee attaches one.
 */
describe('TeamLeavePage attachment policy', () => {
    const EVIDENCE_URL = '/api/files/8f2c1b6e-0000-4000-8000-000000000001'

    beforeEach(() => {
        vi.clearAllMocks()
        api.getLeaveStatusHistories.mockResolvedValue([])
        api.getLeaveTypes.mockResolvedValue([
            { id: 1, name: 'Annual Leave', attachmentPolicy: 'None' },
            { id: 2, name: 'Military Leave', attachmentPolicy: 'Required' },
        ] as never)
    })

    it('holds Approve until the required document is attached', async () => {
        api.getAnnualLeaves.mockResolvedValue([{ ...BASE_LEAVE, leaveTypeId: 2, evidenceUrl: null }] as never)

        renderPage()

        const row = await screen.findByRole('row', { name: /Maria Ioannou/ })
        expect(within(row).getByRole('button', { name: 'Approve' })).toBeDisabled()
        expect(within(row).getByText(/Awaiting document/)).toBeInTheDocument()
    })

    it('offers Approve once the document is there', async () => {
        api.getAnnualLeaves.mockResolvedValue([{ ...BASE_LEAVE, leaveTypeId: 2, evidenceUrl: EVIDENCE_URL }] as never)

        renderPage()

        const row = await screen.findByRole('row', { name: /Maria Ioannou/ })
        expect(within(row).getByRole('button', { name: 'Approve' })).toBeEnabled()
        expect(within(row).queryByText(/Awaiting document/)).not.toBeInTheDocument()
    })

    it('never holds a type that asks for no document', async () => {
        api.getAnnualLeaves.mockResolvedValue([{ ...BASE_LEAVE, leaveTypeId: 1, evidenceUrl: null }] as never)

        renderPage()

        const row = await screen.findByRole('row', { name: /Maria Ioannou/ })
        expect(within(row).getByRole('button', { name: 'Approve' })).toBeEnabled()
    })
})

describe('TeamLeavePage approval stages', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        api.getLeaveStatusHistories.mockResolvedValue([])
        api.getLeaveTypes.mockResolvedValue([
            { id: 1, name: 'Annual Leave', requiresManagerApproval: true, requiresHrApproval: true, attachmentPolicy: 'None' },
        ] as never)
    })

    it("labels a manager's Approve as sending the request to HR when the type asks for HR", async () => {
        api.getAnnualLeaves.mockResolvedValue([BASE_LEAVE] as never)
        renderPageAs(MANAGER)

        const row = await screen.findByRole('row', { name: /Maria Ioannou/ })
        expect(within(row).getByRole('button', { name: 'Approve & send to HR' })).toBeInTheDocument()
    })

    it('shows a manager a request that is with HR without Approve or Reject', async () => {
        api.getAnnualLeaves.mockResolvedValue([{ ...BASE_LEAVE, status: 'AwaitingHrApproval' }] as never)
        renderPageAs(MANAGER)

        const row = await screen.findByRole('row', { name: /Maria Ioannou/ })
        expect(within(row).getByText('With HR')).toBeInTheDocument()
        expect(within(row).queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument()
        expect(within(row).queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument()
    })

    it('lets an HR Administrator approve a request that is with HR', async () => {
        api.getAnnualLeaves.mockResolvedValue([{ ...BASE_LEAVE, status: 'AwaitingHrApproval' }] as never)
        renderPageAs(HR_ADMIN)

        const row = await screen.findByRole('row', { name: /Maria Ioannou/ })
        expect(within(row).getByRole('button', { name: 'Approve' })).toBeEnabled()
    })
})

/*
 * A Manager returns a request at their own stage, as HR does at theirs: Return
 * sits first, before Approve and Reject (`ReturnAnnualLeave`).
 */
describe('TeamLeavePage return', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        api.getLeaveStatusHistories.mockResolvedValue([])
        api.getHolidays.mockResolvedValue([])
        api.getLeaveTypes.mockResolvedValue([
            { id: 1, name: 'Annual Leave', requiresManagerApproval: true, requiresHrApproval: false, attachmentPolicy: 'None' },
        ] as never)
    })

    it('offers a manager Return, Approve and Reject, in that order', async () => {
        api.getAnnualLeaves.mockResolvedValue([BASE_LEAVE] as never)
        renderPageAs(MANAGER)

        const row = await screen.findByRole('row', { name: /Maria Ioannou/ })
        const labels = within(row).getAllByRole('button').map((b) => b.textContent)
        expect(labels.filter((l) => l !== 'View')).toEqual(['Return', 'Approve', 'Reject'])
    })

    it('opens the Return dialog on the request', async () => {
        api.getAnnualLeaves.mockResolvedValue([BASE_LEAVE] as never)
        renderPageAs(MANAGER)

        const row = await screen.findByRole('row', { name: /Maria Ioannou/ })
        fireEvent.click(within(row).getByRole('button', { name: 'Return' }))

        expect(await screen.findByText('Return leave request')).toBeInTheDocument()
        expect(screen.getByLabelText('From')).toHaveValue('2026-03-04')
    })

    it('offers no Return on a request that is with HR', async () => {
        api.getAnnualLeaves.mockResolvedValue([{ ...BASE_LEAVE, status: 'AwaitingHrApproval' }] as never)
        renderPageAs(MANAGER)

        const row = await screen.findByRole('row', { name: /Maria Ioannou/ })
        expect(within(row).queryByRole('button', { name: 'Return' })).not.toBeInTheDocument()
    })
})

/*
 * A Manager exports the same CSV as HR's Leave Management, of the rows the current
 * tab shows — the list is already scoped to their departments by the server.
 */
describe('TeamLeavePage CSV export', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        api.getLeaveStatusHistories.mockResolvedValue([])
        api.getLeaveTypes.mockResolvedValue([{ id: 1, name: 'Annual Leave' }] as never)
    })

    it('downloads the requests in the current tab, without the private reason', async () => {
        api.getAnnualLeaves.mockResolvedValue([
            { ...BASE_LEAVE, createdAt: '2026-02-20T09:00:00Z', duration: 'Full', delegateName: 'Andreas Georgiou' },
            { ...BASE_LEAVE, id: 'L-2', employeeName: 'Petros Approved', status: 'Approved', createdAt: '2026-02-10T09:00:00Z', duration: 'Full' },
        ] as never)

        renderPage()
        await screen.findByRole('row', { name: /Maria Ioannou/ })

        fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }))

        expect(csv.downloadCsv).toHaveBeenCalledTimes(1)
        const [file, name] = csv.downloadCsv.mock.calls[0]
        expect(name).toMatch(/^leave-requests-\d{4}-\d{2}-\d{2}\.csv$/)
        expect(file).toContain('Maria Ioannou,Engineering,Annual Leave,2026-03-04,2026-03-06')
        expect(file).toContain('Andreas Georgiou')
        // The Pending tab is showing, so the approved request is not in the file.
        expect(file).not.toContain('Petros Approved')
        expect(file).not.toContain('Family trip')
    })
})

/*
 * A Manager narrows the queue by name, leave type and dates. The filters apply
 * before the status tabs, so the counts follow them. A date range shows every
 * request that overlaps it — one day in both boxes is "who is off that day".
 */
describe('TeamLeavePage search and filters', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        api.getLeaveStatusHistories.mockResolvedValue([])
        api.getLeaveTypes.mockResolvedValue([
            { id: 1, name: 'Annual Leave' },
            { id: 2, name: 'Sick Leave' },
        ] as never)
        api.getAnnualLeaves.mockResolvedValue([
            { ...BASE_LEAVE, createdAt: '2026-02-20T09:00:00Z' },
            {
                ...BASE_LEAVE, id: 'L-2', employeeName: 'Petros Kyriakou', leaveTypeId: 2,
                startDate: '2026-04-10', endDate: '2026-04-10', createdAt: '2026-02-21T09:00:00Z',
            },
        ] as never)
    })

    it('finds a request by the employee name', async () => {
        renderPage()
        await screen.findByRole('row', { name: /Maria Ioannou/ })

        fireEvent.change(screen.getByRole('textbox', { name: 'Search by name' }), { target: { value: 'petros' } })

        expect(screen.getByRole('row', { name: /Petros Kyriakou/ })).toBeInTheDocument()
        expect(screen.queryByRole('row', { name: /Maria Ioannou/ })).not.toBeInTheDocument()
    })

    it('shows the requests overlapping a date, and says so when none do', async () => {
        renderPage()
        await screen.findByRole('row', { name: /Maria Ioannou/ })

        fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2026-03-05' } })
        fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2026-03-05' } })

        expect(screen.getByRole('row', { name: /Maria Ioannou/ })).toBeInTheDocument()
        expect(screen.queryByRole('row', { name: /Petros Kyriakou/ })).not.toBeInTheDocument()

        fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2026-03-07' } })
        fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2026-03-09' } })
        expect(screen.getByText('No matching requests')).toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
        expect(screen.getByRole('row', { name: /Petros Kyriakou/ })).toBeInTheDocument()
    })

    it('narrows to one leave type', async () => {
        renderPage()
        await screen.findByRole('row', { name: /Maria Ioannou/ })

        fireEvent.mouseDown(screen.getByRole('combobox'))
        fireEvent.click(await screen.findByRole('option', { name: 'Sick Leave' }))
        await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())

        expect(screen.getByRole('row', { name: /Petros Kyriakou/ })).toBeInTheDocument()
        expect(screen.queryByRole('row', { name: /Maria Ioannou/ })).not.toBeInTheDocument()
    })
})
