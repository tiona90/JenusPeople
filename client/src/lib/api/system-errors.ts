import apiClient from './client'
import type { LogPage, LogSummary, SystemError } from '../types'

// The faults the system hit, newest first — what a System Administrator's bell
// lists and the System Log page shows. System Administrator only on the server.
// Wrap it in an arrow when passing to a React Query queryFn, which would hand it the context in `take`.
export async function getSystemErrors(take?: number) {
    const response = await apiClient.get<SystemError[]>('/systemerrors', { params: take ? { take } : undefined })
    return response.data
}

// Empties the System Log. System Administrator only on the server.
export async function clearSystemErrors() {
    await apiClient.delete('/systemerrors')
}

// One day of the server's own log, newest first. System Administrator only on the server.
export async function getSystemLog(params: { date?: string; minLevel?: string; search?: string; take?: number }) {
    const response = await apiClient.get<LogPage>('/systemlog', { params })
    return response.data
}

// How the API behaved today (requests, failures, response times) for the dashboard.
// System Administrator only on the server. Zero-arg, so safe as a queryFn.
export async function getSystemLogSummary() {
    const response = await apiClient.get<LogSummary>('/systemlog/summary')
    return response.data
}
