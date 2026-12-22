import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AssistantPage from './AssistantPage'

vi.mock('../../lib/api', () => ({ askAssistant: vi.fn(), getAssistantSuggestions: vi.fn(), getAssistantStatus: vi.fn() }))
const signedIn = vi.hoisted(() => ({ roles: ['HR Administrator'] as string[] }))
vi.mock('../../lib/mobx', () => ({ useStore: () => ({ authStore: { user: { id: 'u1', displayName: 'Helen Hr', roles: signedIn.roles } } }) }))

const scrollTo = vi.fn()

// The history panel sits beside the chat from the md breakpoint up; below it, behind a History button.
function setWide(wide: boolean) {
    window.matchMedia = ((query: string) => ({
        matches: wide, media: query, onchange: null, addListener: () => {}, removeListener: () => {},
        addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia
}

const api = vi.mocked(await import('../../lib/api'))

const INPUT = 'Ask about approvals, absences, balances, attendance or timesheets…'

function renderPage() {
    window.HTMLElement.prototype.scrollTo = scrollTo as unknown as typeof window.HTMLElement.prototype.scrollTo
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
    signedIn.roles = ['HR Administrator']
    window.localStorage.clear()
    setWide(true)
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

describe('Assistant conversations', () => {
    const answer = (text: string) => ({ intent: 'x', text, items: [], suggestions: [] })

    async function askOne(text: string) {
        const input = screen.getByPlaceholderText(INPUT)
        fireEvent.change(input, { target: { value: text } })
        fireEvent.keyDown(input, { key: 'Enter' })
        await waitFor(() => expect(input).toHaveValue(''))
    }

    it('New chat starts empty and keeps the old conversation in the list', async () => {
        api.askAssistant.mockResolvedValue(answer('Answer one'))
        renderPage()
        await askOne('First topic')
        await screen.findByText('Answer one')
        fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
        expect(screen.queryByText('Answer one')).not.toBeInTheDocument()
        expect(screen.getByText('Saved on this device only.')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: /^First topic/ })).toBeInTheDocument()
    })

    it('reopening restores the messages and sends that conversation\'s history', async () => {
        api.askAssistant.mockResolvedValue(answer('Answer one'))
        renderPage()
        await askOne('First topic')
        await screen.findByText('Answer one')
        fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
        api.askAssistant.mockResolvedValue(answer('Other answer'))
        await askOne('Second topic')
        await screen.findByText('Other answer')
        fireEvent.click(screen.getByRole('button', { name: /^First topic/ }))
        expect(await screen.findByText('Answer one')).toBeInTheDocument()
        expect(screen.queryByText('Other answer')).not.toBeInTheDocument()
        await askOne('Follow up')
        await waitFor(() => expect(api.askAssistant).toHaveBeenLastCalledWith('Follow up', [
            { role: 'user', text: 'First topic' },
            { role: 'assistant', text: 'Answer one' },
        ]))
    })

    it('loads saved conversations for the signed-in user and survives corrupt storage', async () => {
        window.localStorage.setItem('assistant-conversations:u1', '{broken')
        renderPage()
        expect(screen.getByText('Your conversations will show up here.')).toBeInTheDocument()
    })

    it('deletes one conversation after confirming, and clears all', async () => {
        api.askAssistant.mockResolvedValue(answer('A'))
        renderPage()
        await askOne('Topic A')
        await screen.findByText('A')
        fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
        await askOne('Topic B')
        await waitFor(() => expect(screen.getAllByText('A').length).toBeGreaterThan(0))
        await waitFor(() => expect(api.askAssistant).toHaveBeenCalledTimes(2))

        fireEvent.click(screen.getByRole('button', { name: 'Delete conversation Topic A' }))
        fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        expect(screen.queryByRole('button', { name: /^Topic A/ })).not.toBeInTheDocument()
        expect(screen.getByRole('button', { name: /^Topic B/ })).toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: 'Clear all' }))
        const dialog = await screen.findByRole('dialog')
        fireEvent.click(within(dialog).getByRole('button', { name: 'Clear all' }))
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        expect(screen.getByText('Your conversations will show up here.')).toBeInTheDocument()
        expect(window.localStorage.getItem('assistant-conversations:u1')).toBeNull()
    })

    it('drops the oldest when a 31st conversation is started', async () => {
        const seeded = Array.from({ length: 30 }, (_, i) => ({
            id: `c${i}`, title: `Old ${i}`, createdAt: 1000 + i, updatedAt: 1000 + i,
            turns: [{ id: 1, from: 'user', text: `Old ${i}` }],
        }))
        window.localStorage.setItem('assistant-conversations:u1', JSON.stringify(seeded))
        api.askAssistant.mockResolvedValue(answer('ok'))
        renderPage()
        await askOne('Brand new')
        await screen.findByText('ok')
        expect(screen.queryByRole('button', { name: /^Old 0/ })).not.toBeInTheDocument()
        expect(screen.getByRole('button', { name: /^Old 1\b/ })).toBeInTheDocument()
        expect(JSON.parse(window.localStorage.getItem('assistant-conversations:u1')!)).toHaveLength(30)
    })

    it('scrolls the message list after sending and when the answer arrives', async () => {
        api.askAssistant.mockResolvedValue(answer('Done'))
        renderPage()
        scrollTo.mockClear()
        await askOne('Scroll please')
        await screen.findByText('Done')
        expect(scrollTo).toHaveBeenCalled()
        const callsAfterAnswer = scrollTo.mock.calls.length
        expect(scrollTo.mock.calls[callsAfterAnswer - 1][0]).toMatchObject({ top: expect.any(Number) })
    })

    it('does not scroll on unrelated rerenders such as typing', async () => {
        renderPage()
        scrollTo.mockClear()
        fireEvent.change(screen.getByPlaceholderText(INPUT), { target: { value: 'typing…' } })
        expect(scrollTo).not.toHaveBeenCalled()
    })

    it('on a narrow screen the history sits behind a History button', async () => {
        setWide(false)
        window.localStorage.setItem('assistant-conversations:u1', JSON.stringify([
            { id: 'c1', title: 'Saved one', createdAt: 1, updatedAt: 1, turns: [{ id: 1, from: 'user', text: 'Saved one' }] },
        ]))
        renderPage()
        expect(screen.queryByText('Saved one')).not.toBeInTheDocument()
        fireEvent.click(screen.getByRole('button', { name: /history/i }))
        fireEvent.click(await screen.findByRole('button', { name: /^Saved one/ }))
        await waitFor(() => expect(screen.queryByRole('presentation')).not.toBeInTheDocument())
        expect(screen.getAllByText('Saved one').length).toBeGreaterThan(0)
    })

    it('shows the side panel sections and flips the guardrail line with the Claude status', async () => {
        renderPage()
        expect(screen.getByText('What I can see')).toBeInTheDocument()
        expect(screen.getByText('Projects and project hours')).toBeInTheDocument()
        expect(screen.getByText('Answers cover your departments only')).toBeInTheDocument()
        expect(await screen.findByText('Answered by keyword matching, no AI model')).toBeInTheDocument()
        expect(screen.queryByText('Questions are processed by Claude')).not.toBeInTheDocument()
    })

    it('says Questions are processed by Claude in the guardrails when Claude is on', async () => {
        api.getAssistantStatus.mockResolvedValue({ claude: true })
        renderPage()
        expect(await screen.findByText('Questions are processed by Claude')).toBeInTheDocument()
        expect(screen.queryByText('Answered by keyword matching, no AI model')).not.toBeInTheDocument()
    })
})

describe('Assistant page for a Manager', () => {
    beforeEach(() => { signedIn.roles = ['Manager'] })

    it('greets with the team wording and a team subtitle', () => {
        renderPage()
        expect(screen.getByText("Hi Helen. I can tell you what's waiting for you, who in your team is away, whose balance is low, who's late today and whose timesheet is missing.")).toBeInTheDocument()
        expect(screen.getByText("Grounded in your team's leave, attendance and timesheets")).toBeInTheDocument()
        expect(screen.getByText("Answers use your team's data in WorkTrack.")).toBeInTheDocument()
    })

    it('drops the birthdays line and scopes the guardrail to the team', () => {
        renderPage()
        expect(screen.getByText('Projects and project hours')).toBeInTheDocument()
        expect(screen.queryByText('Headcount, birthdays, anniversaries')).not.toBeInTheDocument()
        expect(screen.getByText('Answers cover your team only')).toBeInTheDocument()
        expect(screen.queryByText('Answers cover your departments only')).not.toBeInTheDocument()
        expect(screen.getByText('History stays on this device')).toBeInTheDocument()
    })

    it('reads a user with both roles as HR', () => {
        signedIn.roles = ['Manager', 'HR Administrator']
        renderPage()
        expect(screen.getByText("Grounded in your departments' leave, attendance and timesheets")).toBeInTheDocument()
        expect(screen.getByText('Headcount, birthdays, anniversaries')).toBeInTheDocument()
    })
})
