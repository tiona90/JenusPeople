import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ManagedHoliday } from '../../lib/types'
import HolidayCalendarEditor from './HolidayCalendarEditor'

/*
 * The downloaded calendar is wrong in places — date.nager.at lists Christmas Eve as a
 * Cyprus public holiday — so the System Administrator sees the year's dates under
 * Holiday calendar and adds, removes and restores them. Each click saves at once.
 */
vi.mock('../../lib/api/holidays', () => ({
    getManagedHolidays: vi.fn(),
    addHoliday: vi.fn(),
    removeHoliday: vi.fn(),
    restoreHoliday: vi.fn(),
}))

const api = vi.mocked(await import('../../lib/api/holidays'))
const YEAR = new Date().getFullYear()

const HOLIDAYS: ManagedHoliday[] = [
    { id: 1, date: `${YEAR}-04-14T00:00:00`, localName: 'Τρίτη της Διακαινησίμου', englishName: 'Easter Tuesday', isCustom: false, isExcluded: true },
    { id: 2, date: `${YEAR}-07-01T00:00:00`, localName: 'Company day', englishName: 'Company day', isCustom: true, isExcluded: false },
    { id: 3, date: `${YEAR}-12-24T00:00:00`, localName: 'Παραμονή Χριστουγέννων', englishName: 'Christmas Eve', isCustom: false, isExcluded: false },
]

function renderEditor(countryCode: string | null = 'CY') {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
        <QueryClientProvider client={client}>
            <HolidayCalendarEditor countryCode={countryCode} />
        </QueryClientProvider>,
    )
}

describe('HolidayCalendarEditor', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        api.getManagedHolidays.mockResolvedValue(HOLIDAYS)
        api.addHoliday.mockResolvedValue(HOLIDAYS[1])
        api.removeHoliday.mockResolvedValue(undefined)
        api.restoreHoliday.mockResolvedValue(undefined)
    })

    it('lists the current year with official, added and removed dates told apart', async () => {
        renderEditor()

        const eve = await screen.findByTestId('holiday-3')
        expect(api.getManagedHolidays).toHaveBeenCalledWith(YEAR)
        expect(within(eve).getByText('Christmas Eve')).toBeInTheDocument()
        expect(within(eve).getByText('24 Dec')).toBeInTheDocument()
        expect(within(eve).getByText('Official')).toBeInTheDocument()
        expect(within(screen.getByTestId('holiday-2')).getByText('Added')).toBeInTheDocument()
        const removed = screen.getByTestId('holiday-1')
        expect(within(removed).getByText('Removed')).toBeInTheDocument()
        expect(within(removed).getByRole('button', { name: /restore easter tuesday/i })).toBeInTheDocument()
    })

    it('removes a date', async () => {
        renderEditor()

        fireEvent.click(await screen.findByRole('button', { name: /remove christmas eve/i }))

        await waitFor(() => expect(api.removeHoliday).toHaveBeenCalledWith(3))
    })

    it('restores a removed date', async () => {
        renderEditor()

        fireEvent.click(await screen.findByRole('button', { name: /restore easter tuesday/i }))

        await waitFor(() => expect(api.restoreHoliday).toHaveBeenCalledWith(1))
    })

    it('adds a date with a name', async () => {
        renderEditor()
        await screen.findByTestId('holiday-3')

        fireEvent.click(screen.getByRole('button', { name: /add holiday/i }))
        fireEvent.change(screen.getByLabelText('Holiday date'), { target: { value: `${YEAR}-08-03` } })
        fireEvent.change(screen.getByLabelText('Holiday name'), { target: { value: 'Summer close' } })
        fireEvent.click(screen.getByRole('button', { name: /^save holiday$/i }))

        await waitFor(() => expect(api.addHoliday).toHaveBeenCalledWith(`${YEAR}-08-03`, 'Summer close'))
    })

    // A failed Remove used to keep its alert up after a later Restore succeeded, because
    // each mutation's error was only cleared when that same mutation ran again.
    it('drops an earlier error once another action starts', async () => {
        api.removeHoliday.mockRejectedValueOnce(new Error('Holiday not found.'))
        renderEditor()

        fireEvent.click(await screen.findByRole('button', { name: /remove christmas eve/i }))
        expect(await screen.findByRole('alert')).toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: /restore easter tuesday/i }))

        await waitFor(() => expect(api.restoreHoliday).toHaveBeenCalledWith(1))
        await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    })

    // Adding a date outside the year on screen used to succeed with nothing visibly
    // happening; the list follows the date to its year.
    it('shows the year of a date that was just added', async () => {
        renderEditor()
        await screen.findByTestId('holiday-3')

        fireEvent.click(screen.getByRole('button', { name: /add holiday/i }))
        fireEvent.change(screen.getByLabelText('Holiday date'), { target: { value: `${YEAR + 1}-01-02` } })
        fireEvent.change(screen.getByLabelText('Holiday name'), { target: { value: 'New year close' } })
        fireEvent.click(screen.getByRole('button', { name: /^save holiday$/i }))

        await waitFor(() => expect(api.addHoliday).toHaveBeenCalledWith(`${YEAR + 1}-01-02`, 'New year close'))
        await waitFor(() => expect(api.getManagedHolidays).toHaveBeenCalledWith(YEAR + 1))
        expect(screen.getByText(`Holidays in ${YEAR + 1}`)).toBeInTheDocument()
    })

    it('steps to the next year', async () => {
        renderEditor()
        await screen.findByTestId('holiday-3')

        fireEvent.click(screen.getByRole('button', { name: /next year/i }))

        await waitFor(() => expect(api.getManagedHolidays).toHaveBeenCalledWith(YEAR + 1))
    })

    it('asks for a calendar first when none is saved', () => {
        renderEditor(null)

        expect(screen.getByText(/choose a holiday calendar and save/i)).toBeInTheDocument()
        expect(api.getManagedHolidays).not.toHaveBeenCalled()
    })
})
