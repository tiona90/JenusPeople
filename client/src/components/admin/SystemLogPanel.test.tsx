import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LogPage } from '../../lib/types'
import { shortExceptionType } from '../../lib/system-errors'
import SystemLogPanel from './SystemLogPanel'

vi.mock('../../lib/api', () => ({ getSystemLog: vi.fn() }))

const api = vi.mocked(await import('../../lib/api'))

const PAGE: LogPage = {
    date: '2026-12-18',
    availableDates: ['2026-12-18', '2026-12-17'],
    matched: 2,
    totalLines: 40,
    warningCount: 5,
    errorCount: 1,
    lastError: { timestampUtc: '2026-12-18T08:00:02Z', level: 'Error', message: 'Failed in reminder', sourceContext: null, correlationId: 'c3', requestPath: null, exception: null },
    entries: [
        { timestampUtc: '2026-12-18T08:00:02Z', level: 'Error', message: 'Failed in reminder', sourceContext: 'Reminders', correlationId: 'c3', requestPath: null, exception: 'System.Exception: boom' },
        { timestampUtc: '2026-12-18T08:00:00Z', level: 'Information', message: 'GET /api/x responded 200 in 6.8 ms', sourceContext: null, correlationId: null, requestPath: '/api/x', exception: null },
    ],
}

function renderPage() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
        <MemoryRouter initialEntries={['/admin/system-log']}>
            <QueryClientProvider client={queryClient}>
                <SystemLogPanel />
            </QueryClientProvider>
        </MemoryRouter>,
    )
}

beforeEach(() => {
    vi.clearAllMocks()
    window.HTMLElement.prototype.scrollIntoView = vi.fn()
    api.getSystemLog.mockResolvedValue(PAGE)
})

describe('System Log', () => {
    it('lists the server log lines, newest first', async () => {
        renderPage()
        const rows = await screen.findAllByTestId('log-row')
        expect(rows).toHaveLength(2)
        expect(rows[0]).toHaveTextContent('Failed in reminder')
        expect(rows[0]).toHaveTextContent('ERROR')
        expect(api.getSystemLog).toHaveBeenCalledWith(expect.objectContaining({ minLevel: 'Debug' }))
    })

    it('expands a line to its exception and correlation id', async () => {
        renderPage()
        const rows = await screen.findAllByTestId('log-row')
        fireEvent.click(rows[0].firstElementChild!)
        expect(screen.getByText('System.Exception: boom')).toBeInTheDocument()
        expect(screen.getByText('c3')).toBeInTheDocument()
    })

    it('asks the server for the chosen level and search', async () => {
        renderPage()
        await screen.findAllByTestId('log-row')
        fireEvent.change(screen.getByLabelText('Log level'), { target: { value: 'Error' } })
        fireEvent.change(screen.getByLabelText('Search the log'), { target: { value: 'boom' } })
        await vi.waitFor(() => expect(api.getSystemLog).toHaveBeenCalledWith(expect.objectContaining({ minLevel: 'Error', search: 'boom' })))
    })
})

describe('System Log tiles', () => {
    it('show the whole day\'s figures and act as the level filter', async () => {
        renderPage()
        await screen.findAllByTestId('log-row')

        expect(screen.getByText('Log lines').parentElement?.children[1]).toHaveTextContent('40')
        expect(screen.getByText('Warnings').parentElement?.children[1]).toHaveTextContent('5')
        expect(screen.getByText('Errors').parentElement?.children[1]).toHaveTextContent('1')
        expect(screen.getByText('Last error').parentElement?.children[2]).toHaveTextContent('Failed in reminder')

        fireEvent.click(screen.getByText('Errors'))
        await vi.waitFor(() => expect(api.getSystemLog).toHaveBeenCalledWith(expect.objectContaining({ minLevel: 'Error' })))
    })

    it('say so when nothing failed', async () => {
        api.getSystemLog.mockResolvedValue({ ...PAGE, errorCount: 0, lastError: null })
        renderPage()
        expect(await screen.findByText('nothing failed')).toBeInTheDocument()
        expect(screen.getByText('no errors on this day')).toBeInTheDocument()
    })
})

describe('shortExceptionType', () => {
    it('keeps the last segment of a dotted name and a bare name whole', () => {
        expect(shortExceptionType('System.IO.IOException')).toBe('IOException')
        expect(shortExceptionType('Boom')).toBe('Boom')
    })
})
