import type { BreakClock } from './break-policy'

/** The break alarm sounds when this much of the allowance is left. */
export const BREAK_WARNING_SECONDS = 180

/** True once a counting-down break clock is at or under the warning threshold (and not yet over). */
export function isBreakEnding(clock: BreakClock | null): boolean {
    return clock?.kind === 'remaining' && clock.seconds <= BREAK_WARNING_SECONDS
}

const firedKey = (breakSince: string) => `break-alarm:${breakSince}`

/** Whether this break (keyed by its start instant) has already sounded its alarm — survives a reload. */
export function alarmAlreadyFired(breakSince: string): boolean {
    try { return sessionStorage.getItem(firedKey(breakSince)) === '1' } catch { return false }
}

export function markAlarmFired(breakSince: string): void {
    try { sessionStorage.setItem(firedKey(breakSince), '1') } catch { /* storage unavailable */ }
}

/** Three short beeps. Silent (never throws) when the browser blocks audio. */
export function playBreakAlarm(): void {
    try {
        const Ctx: typeof AudioContext | undefined =
            window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!Ctx) return
        const ctx = new Ctx()
        for (let i = 0; i < 3; i++) {
            const start = ctx.currentTime + i * 0.45
            const osc = ctx.createOscillator()
            const gain = ctx.createGain()
            osc.type = 'sine'
            osc.frequency.value = 880
            gain.gain.setValueAtTime(0.0001, start)
            gain.gain.exponentialRampToValueAtTime(0.35, start + 0.03)
            gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.3)
            osc.connect(gain).connect(ctx.destination)
            osc.start(start)
            osc.stop(start + 0.32)
        }
        window.setTimeout(() => { void ctx.close() }, 2000)
    } catch { /* audio blocked or unsupported */ }
}

/** A desktop notification, so the warning reaches a user on another tab. Only if already permitted. */
export function notifyBreakEnding(): void {
    try {
        if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
        new Notification('Your break ends in 3 minutes', { body: 'Remember to resume work.' })
    } catch { /* ignore */ }
}

/** Ask once, at break start (a user gesture), so the alert can reach another tab. */
export function requestAlarmPermission(): void {
    try {
        if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
            void Notification.requestPermission()
        }
    } catch { /* ignore */ }
}
