import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AssistantPage from './AssistantPage'

vi.mock('../../lib/api', () => ({ askAssistant: vi.fn(), getAssistantSuggestions: vi.fn() }))
vi.mock('../../lib/mobx', () => ({ useStore: () => ({ authStore: { user: { displayName: 'Helen Hr' } } }) }))

const api = vi.mocked(await import('../../lib/api'))

const INPUT = 'Ask about approvals, absences, balances, attendance or timesheets…'

function renderPage() {
    window.HTMLElement.prototype.scrollIntoView = vi.fn()
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
        <MemoryRouter initialEntries={['/assistant']}>
            <QueryClientProvider client={queryClient}>
                <Routes>
                    <Route path="/assistant" element={<AssistantPage />} />
                    <Route path="/leave-management" element={<div>Leave page</div>} />
                </Routes>
            </QueryClientProvider>
        </MemoryRouter>,
    )
}

beforeEach(() => {
    vi.clearAllMocks()
    api.getAssistantSuggestions.mockResolvedValue(['Who is away today?', 'What is waiting for me?'])
})

describe('Assistant page', () => {
    it('shows the greeting and the suggestion chips', async () => {
        renderPage()
        expect(screen.getByText(/Hi Helen\. I can tell you what's waiting for you/)).toBeInTheDocument()
        expect(await screen.findByRole('button', { name: 'Who is away today?' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'What is waiting for me?' })).toBeInTheDocument()
        expect(screen.getByText("Answers use your departments' data in WorkTrack.")).toBeInTheDocument()
    })

    it('clicking a chip sends its text and renders the answer with linked items', async () => {
        api.askAssistant.mockResolvedValue({
            intent: 'away-today', text: '2 away today', suggestions: [],
            items: [
                { title: 'Maria', subtitle: 'Finance', link: '/leave-management' },
                { title: 'Nikos', subtitle: null, link: null },
            ],
        })
        renderPage()
        fireEvent.click(await screen.findByRole('button', { name: 'Who is away today?' }))
        await waitFor(() => expect(api.askAssistant).toHaveBeenCalledWith('Who is away today?'))
        expect(await screen.findByText('2 away today')).toBeInTheDocument()
        expect(screen.getByText('Nikos')).toBeInTheDocument()
        fireEvent.click(screen.getByText('Maria'))
        expect(await screen.findByText('Leave page')).toBeInTheDocument()
    })

    it('Enter sends and Shift+Enter does not', async () => {
        api.askAssistant.mockResolvedValue({ intent: 'x', text: 'Answer', items: [], suggestions: [] })
        renderPage()
        const input = screen.getByPlaceholderText(INPUT)
        fireEvent.change(input, { target: { value: 'hello' } })
        fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
        expect(api.askAssistant).not.toHaveBeenCalled()
        fireEvent.keyDown(input, { key: 'Enter' })
        await waitFor(() => expect(api.askAssistant).toHaveBeenCalledWith('hello'))
        expect(await screen.findByText('Answer')).toBeInTheDocument()
        expect(input).toHaveValue('')
    })

    it('an unknown answer shows its suggestions as chips', async () => {
        api.askAssistant.mockResolvedValue({ intent: 'unknown', text: "I didn't get that.", items: [], suggestions: ['Who is late today?'] })
        renderPage()
        fireEvent.change(screen.getByPlaceholderText(INPUT), { target: { value: 'blah' } })
        fireEvent.click(screen.getByRole('button', { name: /send/i }))
        await screen.findByText("I didn't get that.")
        expect(screen.getByRole('button', { name: 'Who is late today?' })).toBeInTheDocument()
    })

    it('a failed request shows the error bubble and keeps the input usable', async () => {
        api.askAssistant.mockRejectedValue(new Error('boom'))
        renderPage()
        const input = screen.getByPlaceholderText(INPUT)
        fireEvent.change(input, { target: { value: 'hello' } })
        fireEvent.keyDown(input, { key: 'Enter' })
        expect(await screen.findByText("Sorry, I couldn't answer that. Please try again.")).toBeInTheDocument()
        fireEvent.change(input, { target: { value: 'again' } })
        expect(input).not.toBeDisabled()
        expect(screen.getByRole('button', { name: /send/i })).toBeEnabled()
    })
})
