import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
    appendTurn, clearAllAssistantConversations, createConversation, deleteConversation, loadConversations,
    MAX_CONVERSATIONS, MAX_MESSAGES, saveConversations, storageKey, titleFor, trimConversations,
} from './assistant-conversations'
import type { Conversation } from './assistant-conversations'

beforeEach(() => window.localStorage.clear())

const conv = (id: string, updatedAt: number): Conversation => ({ ...createConversation({ from: 'user', text: `q ${id}` }, updatedAt, id) })

describe('titleFor', () => {
    it('keeps a short question and cuts a long one with an ellipsis', () => {
        expect(titleFor('  Who is   away? ')).toBe('Who is away?')
        const t = titleFor('x'.repeat(100))
        expect(t.length).toBe(40)
        expect(t.endsWith('…')).toBe(true)
    })
})

describe('appendTurn', () => {
    it('numbers the turn, bumps the conversation to the top and caps the messages', () => {
        let list = [conv('a', 1), conv('b', 2)]
        list = trimConversations(list)
        expect(list.map((c) => c.id)).toEqual(['b', 'a'])
        list = appendTurn(list, 'a', { from: 'assistant', text: 'hi', items: [] }, 5)
        expect(list.map((c) => c.id)).toEqual(['a', 'b'])
        expect(list[0].turns.map((t) => t.id)).toEqual([1, 2])
        for (let i = 0; i < MAX_MESSAGES + 10; i++) list = appendTurn(list, 'a', { from: 'user', text: `m${i}` }, 6 + i)
        expect(list[0].turns).toHaveLength(MAX_MESSAGES)
        expect(list[0].turns[MAX_MESSAGES - 1].text).toBe(`m${MAX_MESSAGES + 9}`)
    })

    it('ignores an unknown conversation', () => {
        const list = [conv('a', 1)]
        expect(appendTurn(list, 'zzz', { from: 'user', text: 'x' }, 9)).toEqual(list)
    })
})

describe('storage', () => {
    it('round-trips and removes the key when the list is empty', () => {
        saveConversations('u1', [conv('a', 1)])
        expect(loadConversations('u1')).toHaveLength(1)
        expect(loadConversations('u2')).toEqual([])
        saveConversations('u1', [])
        expect(window.localStorage.getItem(storageKey('u1'))).toBeNull()
    })

    it('reads corrupt or old data as empty, and drops malformed entries', () => {
        window.localStorage.setItem(storageKey('u1'), '{not json')
        expect(loadConversations('u1')).toEqual([])
        window.localStorage.setItem(storageKey('u1'), '{"a":1}')
        expect(loadConversations('u1')).toEqual([])
        window.localStorage.setItem(storageKey('u1'), JSON.stringify([{ id: 1 }, conv('ok', 1)]))
        expect(loadConversations('u1').map((c) => c.id)).toEqual(['ok'])
    })

    it('keeps only the newest 30 conversations', () => {
        const list = Array.from({ length: MAX_CONVERSATIONS + 1 }, (_, i) => conv(`c${i}`, i))
        saveConversations('u1', list)
        const loaded = loadConversations('u1')
        expect(loaded).toHaveLength(MAX_CONVERSATIONS)
        expect(loaded.some((c) => c.id === 'c0')).toBe(false)
        expect(loaded[0].id).toBe(`c${MAX_CONVERSATIONS}`)
    })

    it('never throws when storage refuses', () => {
        const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
        expect(() => saveConversations('u1', [conv('a', 1)])).not.toThrow()
        spy.mockRestore()
    })

    it('clears every user\'s keys and nothing else', () => {
        saveConversations('u1', [conv('a', 1)])
        saveConversations('u2', [conv('b', 1)])
        window.localStorage.setItem('tasks-layout', 'list')
        clearAllAssistantConversations()
        expect(loadConversations('u1')).toEqual([])
        expect(loadConversations('u2')).toEqual([])
        expect(window.localStorage.getItem('tasks-layout')).toBe('list')
    })
})

describe('deleteConversation', () => {
    it('removes one', () => {
        expect(deleteConversation([conv('a', 1), conv('b', 2)], 'a').map((c) => c.id)).toEqual(['b'])
    })
})
