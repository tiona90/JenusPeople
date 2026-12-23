import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isEdgeLoginRedirect, recoverFromEdgeLogin } from './edge-login'

describe('edge login (Cloudflare Access) recovery', () => {
    const reload = vi.fn()

    beforeEach(() => {
        sessionStorage.clear()
        reload.mockReset()
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('reads an opaque redirect as the edge sending the caller to its login', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ type: 'opaqueredirect', status: 0 }))
        expect(await isEdgeLoginRedirect('/api')).toBe(true)
    })

    it('reads any real answer from the API as no edge login', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ type: 'basic', status: 401 }))
        expect(await isEdgeLoginRedirect('/api')).toBe(false)
    })

    it('reads a probe that cannot connect at all as no edge login (really offline)', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
        expect(await isEdgeLoginRedirect('/api')).toBe(false)
    })

    it('probes without following the redirect, bypassing the HTTP cache', async () => {
        const fetchMock = vi.fn().mockResolvedValue({ type: 'basic', status: 200 })
        vi.stubGlobal('fetch', fetchMock)
        await isEdgeLoginRedirect('/api')
        expect(fetchMock).toHaveBeenCalledWith(
            '/api/account/user-info',
            expect.objectContaining({ redirect: 'manual', cache: 'no-store', credentials: 'include' }),
        )
    })

    it('reloads the page when the edge wants the caller to sign in', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ type: 'opaqueredirect', status: 0 }))
        expect(await recoverFromEdgeLogin('/api', reload)).toBe(true)
        expect(reload).toHaveBeenCalledOnce()
    })

    it('does not reload when the failure was not the edge', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ type: 'basic', status: 200 }))
        expect(await recoverFromEdgeLogin('/api', reload)).toBe(false)
        expect(reload).not.toHaveBeenCalled()
    })

    it('reloads at most once a minute, so a page the edge keeps refusing cannot loop', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ type: 'opaqueredirect', status: 0 }))
        await recoverFromEdgeLogin('/api', reload)
        expect(await recoverFromEdgeLogin('/api', reload)).toBe(false)
        expect(reload).toHaveBeenCalledOnce()
    })
})
