import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AssistantPage from './AssistantPage'

vi.mock('../../lib/api', () => ({ askAssistant: vi.fn(), getAssistantSuggestions: vi.fn(), getAssistantStatus: vi.fn() }))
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
    api.getAssistantStatus.mockResolvedValue({ claude: false })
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
        await waitFor(() => expect(api.askAssistant).toHaveBeenCalledWith('Who is away today?', []))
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
        await waitFor(() => expect(api.askAssistant).toHaveBeenCalledWith('hello', []))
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

    async function ask(input: HTMLElement, text: string) {
        fireEvent.change(input, { target: { value: text } })
        fireEvent.keyDown(input, { key: 'Enter' })
        await waitFor(() => expect(input).toHaveValue(''))
    }

    it('sends the earlier turns as history, newest last, without the in-flight question', async () => {
        api.askAssistant.mockResolvedValue({ intent: 'x', text: 'First answer', items: [], suggestions: [] })
        renderPage()
        const input = screen.getByPlaceholderText(INPUT)
        await ask(input, 'First question')
        await screen.findByText('First answer')
        await ask(input, 'Second question')
        await waitFor(() => expect(api.askAssistant).toHaveBeenCalledTimes(2))
        expect(api.askAssistant).toHaveBeenLastCalledWith('Second question', [
            { role: 'user', text: 'First question' },
            { role: 'assistant', text: 'First answer' },
        ])
    })

    it('caps history at the last 10 turns of 500 characters and leaves out the error bubble', async () => {
        api.askAssistant.mockResolvedValueOnce({ intent: 'x', text: 'B'.repeat(800), items: [], suggestions: [] })
        api.askAssistant.mockRejectedValueOnce(new Error('boom'))
        api.askAssistant.mockResolvedValue({ intent: 'x', text: 'ok', items: [], suggestions: [] })
        renderPage()
        const input = screen.getByPlaceholderText(INPUT)
        await ask(input, 'q1')
        await screen.findByText('B'.repeat(800))
        await ask(input, 'q2')
        await screen.findByText("Sorry, I couldn't answer that. Please try again.")
        for (let i = 3; i <= 8; i++) {
            await ask(input, `q${i}`)
            await waitFor(() => expect(api.askAssistant).toHaveBeenCalledTimes(i))
            await waitFor(() => expect(screen.getAllByText('ok').length).toBe(i - 2))
        }
        await ask(input, 'q9')
        await waitFor(() => expect(api.askAssistant).toHaveBeenCalledTimes(9))
        const history = api.askAssistant.mock.calls[8][1] as { role: string; text: string }[]
        expect(history).toHaveLength(10)
        expect(history.some((h) => h.text.startsWith("Sorry, I couldn't"))).toBe(false)
        expect(history[history.length - 1]).toEqual({ role: 'assistant', text: 'ok' })
        // No turn in the window is over the cap (the 800-character answer has already left it).
        history.forEach((h) => expect(h.text.length).toBeLessThanOrEqual(500))
    })

    it('never starts the history with an assistant turn, even when an error turn shifts the window', async () => {
        api.askAssistant.mockResolvedValueOnce({ intent: 'x', text: 'ok', items: [], suggestions: [] })
        api.askAssistant.mockRejectedValueOnce(new Error('boom'))
        api.askAssistant.mockResolvedValue({ intent: 'x', text: 'ok', items: [], suggestions: [] })
        renderPage()
        const input = screen.getByPlaceholderText(INPUT)
        await ask(input, 'q1')
        await waitFor(() => expect(screen.getAllByText('ok').length).toBe(1))
        await ask(input, 'q2')
        await screen.findByText("Sorry, I couldn't answer that. Please try again.")
        for (let i = 3; i <= 6; i++) {
            await ask(input, `q${i}`)
            await waitFor(() => expect(screen.getAllByText('ok').length).toBe(i - 1))
        }
        await ask(input, 'q7')
        await waitFor(() => expect(api.askAssistant).toHaveBeenCalledTimes(7))
        const history = api.askAssistant.mock.calls[6][1] as { role: string; text: string }[]
        expect(history.length).toBeLessThanOrEqual(10)
        expect(history[0].role).toBe('user')
    })

    it('truncates a long answer to 500 characters in history', async () => {
        api.askAssistant.mockResolvedValue({ intent: 'x', text: 'B'.repeat(800), items: [], suggestions: [] })
        renderPage()
        const input = screen.getByPlaceholderText(INPUT)
        await ask(input, 'q1')
        await screen.findByText('B'.repeat(800))
        await ask(input, 'q2')
        await waitFor(() => expect(api.askAssistant).toHaveBeenCalledTimes(2))
        expect(api.askAssistant).toHaveBeenLastCalledWith('q2', [
            { role: 'user', text: 'q1' },
            { role: 'assistant', text: 'B'.repeat(500) },
        ])
    })

    it('says Claude processes the questions when the status reports it', async () => {
        api.getAssistantStatus.mockResolvedValue({ claude: true })
        renderPage()
        expect(await screen.findByText("Answers use your departments' data in WorkTrack. Questions are processed by Claude.")).toBeInTheDocument()
    })

    it('keeps the plain footer when Claude is off or the status request fails', async () => {
        api.getAssistantStatus.mockRejectedValue(new Error('nope'))
        renderPage()
        await waitFor(() => expect(api.getAssistantStatus).toHaveBeenCalled())
        expect(screen.getByText("Answers use your departments' data in WorkTrack.")).toBeInTheDocument()
        expect(screen.queryByText(/processed by Claude/)).not.toBeInTheDocument()
    })
})
