import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnnualLeave } from '../../lib/types'
import ReturnLeaveDialog from './ReturnLeaveDialog'

vi.mock('../../lib/api', () => ({ returnLeave: vi.fn(), getHolidays: vi.fn() }))

const api = vi.mocked(await import('../../lib/api'))

const LEAVE: AnnualLeave = {
    id: 'L1', employeeId: 'u-emp', employeeName: 'Maria Employee', duration: 'Full', leaveTypeId: 1,
    reason: 'Trip', evidenceUrl: null, delegateId: null, delegateName: '', status: 'AwaitingHrApproval',
    createdAt: '2027-01-10T00:00:00', approvedAt: null, totalDays: 5, departmentName: 'Engineering',
    childId: null, childName: '',
    startDate: '2027-03-01T00:00:00', endDate: '2027-03-05T00:00:00',
}

function renderDialog(onClose = vi.fn()) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
        <QueryClientProvider client={queryClient}>
            <ReturnLeaveDialog leave={LEAVE} onClose={onClose} />
        </QueryClientProvider>,
    )
    return onClose
}

const confirmButton = () => screen.getByRole('button', { name: 'Return to employee' })

beforeEach(() => {
    vi.clearAllMocks()
    api.returnLeave.mockResolvedValue(undefined)
    api.getHolidays.mockResolvedValue([])
})

describe('ReturnLeaveDialog', () => {
    it('opens on the request\'s own dates and counts the working days', () => {
        renderDialog()

        expect(screen.getByLabelText('From')).toHaveValue('2027-03-01')
        expect(screen.getByLabelText('To')).toHaveValue('2027-03-05')
        expect(screen.getByText('5 working days')).toBeInTheDocument()
    })

    it('leaves public holidays out of the count, as the server charges', async () => {
        api.getHolidays.mockResolvedValue([
            { date: '2027-03-03T00:00:00', localName: 'Holiday', englishName: 'Holiday', countryCode: 'CY' },
        ])
        renderDialog()

        expect(await screen.findByText('4 working days')).toBeInTheDocument()
        expect(api.getHolidays).toHaveBeenCalledWith(2027)
    })

    it('holds Return until a justification is written', () => {
        renderDialog()

        expect(confirmButton()).toBeDisabled()
        fireEvent.change(screen.getByLabelText('Justification'), { target: { value: '   ' } })
        expect(confirmButton()).toBeDisabled()
    })

    it('refuses an end before the start, with the server\'s message', () => {
        renderDialog()

        fireEvent.change(screen.getByLabelText('To'), { target: { value: '2027-02-28' } })
        fireEvent.change(screen.getByLabelText('Justification'), { target: { value: 'One day over' } })

        expect(screen.getByText('The returned dates must lie within the dates requested.')).toBeInTheDocument()
        expect(confirmButton()).toBeDisabled()
    })

    it('sends the edited dates and the justification, then closes', async () => {
        const onClose = renderDialog()

        fireEvent.change(screen.getByLabelText('To'), { target: { value: '2027-03-04' } })
        expect(screen.getByText('4 working days')).toBeInTheDocument()
        fireEvent.change(screen.getByLabelText('Justification'), { target: { value: 'One day over the balance.' } })
        fireEvent.click(confirmButton())

        await waitFor(() => expect(api.returnLeave).toHaveBeenCalledWith('L1', {
            startDate: '2027-03-01', endDate: '2027-03-04', comment: 'One day over the balance.',
        }))
        await waitFor(() => expect(onClose).toHaveBeenCalled())
    })
})
