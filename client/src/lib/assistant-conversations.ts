import type { AssistantAnswer } from './api'

/**
 * The HR Assistant's saved conversations. They live in this browser only (localStorage, one key
 * per signed-in user) and are wiped at sign-out, because the answers carry HR data. Every
 * function here is pure apart from the three that touch storage, and those never throw.
 */
export const MAX_CONVERSATIONS = 30
export const MAX_MESSAGES = 100
export const TITLE_LENGTH = 40
export const STORAGE_PREFIX = 'assistant-conversations:'

export type Turn =
    | { id: number; from: 'user'; text: string }
    | { id: number; from: 'assistant'; text: string; items: AssistantAnswer['items'] }

export type NewTurn =
    | { from: 'user'; text: string }
    | { from: 'assistant'; text: string; items: AssistantAnswer['items'] }

export interface Conversation {
    id: string
    title: string
    createdAt: number
    updatedAt: number
    turns: Turn[]
}

export const storageKey = (userId: string) => `${STORAGE_PREFIX}${userId}`

export function titleFor(text: string): string {
    const t = text.trim().replace(/\s+/g, ' ')
    return t.length > TITLE_LENGTH ? `${t.slice(0, TITLE_LENGTH - 1).trimEnd()}…` : t || 'New chat'
}

export function newConversationId(): string {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

// Newest first; past the cap the oldest go.
export function trimConversations(list: Conversation[]): Conversation[] {
    return [...list].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CONVERSATIONS)
}

export function createConversation(first: NewTurn, now: number, id: string = newConversationId()): Conversation {
    const turn = { ...first, id: 1 } as Turn
    return { id, title: titleFor(first.text), createdAt: now, updatedAt: now, turns: [turn] }
}

// Adds a turn to one conversation, keeps its newest MAX_MESSAGES, and moves it to the top.
export function appendTurn(list: Conversation[], conversationId: string, turn: NewTurn, now: number): Conversation[] {
    const next = list.map((c) => {
        if (c.id !== conversationId) return c
        const lastId = c.turns.length ? c.turns[c.turns.length - 1].id : 0
        const turns = [...c.turns, { ...turn, id: lastId + 1 } as Turn].slice(-MAX_MESSAGES)
        return { ...c, turns, updatedAt: now }
    })
    return trimConversations(next)
}

export function deleteConversation(list: Conversation[], conversationId: string): Conversation[] {
    return list.filter((c) => c.id !== conversationId)
}

function isTurn(t: unknown): t is Turn {
    if (!t || typeof t !== 'object') return false
    const o = t as Record<string, unknown>
    if (typeof o.id !== 'number' || typeof o.text !== 'string') return false
    return o.from === 'user' || (o.from === 'assistant' && Array.isArray(o.items))
}

function isConversation(c: unknown): c is Conversation {
    if (!c || typeof c !== 'object') return false
    const o = c as Record<string, unknown>
    return typeof o.id === 'string' && typeof o.title === 'string' && typeof o.createdAt === 'number'
        && typeof o.updatedAt === 'number' && Array.isArray(o.turns) && o.turns.every(isTurn)
}

export function loadConversations(userId: string): Conversation[] {
    try {
        const raw = window.localStorage.getItem(storageKey(userId))
        if (raw == null) return []
        const parsed: unknown = JSON.parse(raw)
        if (!Array.isArray(parsed)) return []
        return trimConversations(parsed.filter(isConversation).map((c) => ({ ...c, turns: c.turns.slice(-MAX_MESSAGES) })))
    } catch {
        return []
    }
}

export function saveConversations(userId: string, list: Conversation[]): void {
    try {
        if (list.length === 0) window.localStorage.removeItem(storageKey(userId))
        else window.localStorage.setItem(storageKey(userId), JSON.stringify(trimConversations(list)))
    } catch { /* quota or blocked storage: the chat just is not kept */ }
}

// Every user's saved conversations on this browser; called at sign-out.
export function clearAllAssistantConversations(): void {
    try {
        const keys: string[] = []
        for (let i = 0; i < window.localStorage.length; i++) {
            const k = window.localStorage.key(i)
            if (k && k.startsWith(STORAGE_PREFIX)) keys.push(k)
        }
        keys.forEach((k) => window.localStorage.removeItem(k))
    } catch { /* nothing to clear it from */ }
}

// "14:05" for today, otherwise "21 Dec".
export function formatWhen(ts: number, now: number = Date.now()): string {
    const d = new Date(ts)
    const n = new Date(now)
    if (d.toDateString() === n.toDateString()) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    return d.toLocaleDateString([], { day: 'numeric', month: 'short' })
}
