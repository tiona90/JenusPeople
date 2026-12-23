/**
 * The deployed host sits behind Cloudflare Access: without its session, every
 * request — /api included — is answered with a redirect to Access's own login on
 * another origin. A page navigation follows that redirect, but an XHR cannot (it
 * is cross-origin, with no CORS), so axios sees a bare network error and the
 * user is told "Unable to reach server" while sitting on our login page.
 *
 * That happens whenever the Access session ends with the app already open (or
 * the page came from a cache that never asked the network). The fix is to load
 * the page for real, so Access can show its login and send the user back.
 */

const LAST_RELOAD_KEY = 'edge-login:last-reload'
const MIN_RELOAD_INTERVAL_MS = 60_000

/**
 * Whether the API is being redirected away by the edge. A probe with
 * `redirect: 'manual'` returns an `opaqueredirect` response instead of following
 * it; any real answer from the API (200, 401, 500) is not the edge, and a probe
 * that cannot connect at all means the network really is down.
 */
export async function isEdgeLoginRedirect(apiBaseUrl: string): Promise<boolean> {
    try {
        const response = await fetch(`${apiBaseUrl.replace(/\/+$/, '')}/account/user-info`, {
            method: 'GET',
            redirect: 'manual',
            cache: 'no-store',
            credentials: 'include',
        })
        return response.type === 'opaqueredirect'
    } catch {
        return false
    }
}

/**
 * Reloads the page when the edge wants the user to sign in. At most once a
 * minute, so a host that keeps redirecting (a misconfigured policy) shows the
 * error rather than reloading forever. Returns whether it reloaded.
 */
export async function recoverFromEdgeLogin(
    apiBaseUrl: string,
    reload: () => void = () => window.location.reload(),
): Promise<boolean> {
    const last = Number(sessionStorage.getItem(LAST_RELOAD_KEY) ?? 0)
    if (Date.now() - last < MIN_RELOAD_INTERVAL_MS) return false

    if (!(await isEdgeLoginRedirect(apiBaseUrl))) return false

    sessionStorage.setItem(LAST_RELOAD_KEY, String(Date.now()))
    reload()
    return true
}
