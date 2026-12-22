import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../api', () => ({ getCurrentUser: vi.fn(), login: vi.fn(), logout: vi.fn() }))

const api = vi.mocked(await import('../api'))
const { default: AuthStore } = await import('./authStore')

beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    window.localStorage.setItem('assistant-conversations:u1', '[]')
    window.localStorage.setItem('assistant-conversations:u2', '[]')
    window.localStorage.setItem('tasks-layout', 'list')
})

describe('AuthStore sign-out', () => {
    it('clears every saved assistant conversation and nothing else', async () => {
        api.logout.mockResolvedValue(undefined as never)
        await new AuthStore().signOut()
        expect(window.localStorage.getItem('assistant-conversations:u1')).toBeNull()
        expect(window.localStorage.getItem('assistant-conversations:u2')).toBeNull()
        expect(window.localStorage.getItem('tasks-layout')).toBe('list')
    })

    it('clears them even when the logout call fails, and when the session expires', async () => {
        api.logout.mockRejectedValue(new Error('down'))
        await expect(new AuthStore().signOut()).rejects.toThrow()
        expect(window.localStorage.getItem('assistant-conversations:u1')).toBeNull()
        window.localStorage.setItem('assistant-conversations:u1', '[]')
        new AuthStore().expireSession()
        expect(window.localStorage.getItem('assistant-conversations:u1')).toBeNull()
    })
})
