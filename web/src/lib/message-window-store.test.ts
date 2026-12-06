import { afterEach, describe, expect, it } from 'vitest'
import type { ApiClient } from '@/api/client'
import type { DecryptedMessage } from '@/types/api'
import { clearMessageWindow, fetchLatestMessages, getMessageWindowState, ingestIncomingMessages, releaseMessageWindow, setAtBottom, setFollowingRunningTurn, subscribeMessageWindow } from './message-window-store'

function message(seq: number): DecryptedMessage {
    return {
        id: `m${seq}`,
        seq,
        localId: null,
        content: { role: 'agent', content: { type: 'text', text: String(seq) } },
        createdAt: seq
    }
}

function apiReturning(...pages: DecryptedMessage[][]): ApiClient {
    let call = 0
    return {
        getMessages: async () => ({ messages: pages[call++] ?? [], page: { hasMore: true } })
    } as unknown as ApiClient
}

describe('fetchLatestMessages', () => {
    const sessionId = 'session-gap'

    afterEach(() => clearMessageWindow(sessionId))

    it('merges a latest page that overlaps the window', async () => {
        await fetchLatestMessages(apiReturning([message(1), message(2), message(3)]), sessionId)
        await fetchLatestMessages(apiReturning([message(3), message(4)]), sessionId)

        expect(getMessageWindowState(sessionId).messages.map((m) => m.seq)).toEqual([1, 2, 3, 4])
    })

    it('starts over when the latest page begins past the window (reconnect after a long gap)', async () => {
        await fetchLatestMessages(apiReturning([message(1), message(2), message(3)]), sessionId)
        await fetchLatestMessages(apiReturning([message(50), message(51)]), sessionId)

        const state = getMessageWindowState(sessionId)
        expect(state.messages.map((m) => m.seq)).toEqual([50, 51])
        expect(state.hasMore).toBe(true)
    })
})

describe('incoming messages away from the bottom', () => {
    const sessionId = 'session-follow'

    afterEach(() => {
        setFollowingRunningTurn(sessionId, false)
        clearMessageWindow(sessionId)
    })

    it('are held back until the user returns to the bottom', async () => {
        await fetchLatestMessages(apiReturning([message(1)]), sessionId)
        setAtBottom(sessionId, false)

        ingestIncomingMessages(sessionId, [message(2)])

        const state = getMessageWindowState(sessionId)
        expect(state.messages.map((m) => m.seq)).toEqual([1])
        expect(state.pendingCount).toBe(1)
    })

    it('show at once while the running turn has its steps open', async () => {
        await fetchLatestMessages(apiReturning([message(1)]), sessionId)
        setAtBottom(sessionId, false)
        setFollowingRunningTurn(sessionId, true)

        ingestIncomingMessages(sessionId, [message(2)])
        expect(getMessageWindowState(sessionId).messages.map((m) => m.seq)).toEqual([1, 2])

        setFollowingRunningTurn(sessionId, false)
        ingestIncomingMessages(sessionId, [message(3)])
        expect(getMessageWindowState(sessionId).messages.map((m) => m.seq)).toEqual([1, 2])
        expect(getMessageWindowState(sessionId).pendingCount).toBe(1)
    })
})

describe('switching away from a session and back', () => {
    const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve))

    it('keeps the window of a recent session, held at the bottom with pending rows joined', async () => {
        const sessionId = 'session-retained'
        const unsubscribe = subscribeMessageWindow(sessionId, () => undefined)
        await fetchLatestMessages(apiReturning([message(1)]), sessionId)
        setAtBottom(sessionId, false)
        ingestIncomingMessages(sessionId, [message(2)])

        unsubscribe()
        releaseMessageWindow(sessionId)
        await flush()
        ingestIncomingMessages(sessionId, [message(3)])

        const state = getMessageWindowState(sessionId)
        expect(state.messages.map((m) => m.seq)).toEqual([1, 2, 3])
        expect(state.atBottom).toBe(true)
        clearMessageWindow(sessionId)
    })

    it('drops the window of a session pushed out of the recent few', async () => {
        const ids = Array.from({ length: 7 }, (_, i) => `session-lru-${i}`)
        for (const id of ids) {
            const unsubscribe = subscribeMessageWindow(id, () => undefined)
            await fetchLatestMessages(apiReturning([message(1)]), id)
            unsubscribe()
            releaseMessageWindow(id)
        }
        await flush()

        expect(getMessageWindowState(ids[0]).messagesVersion).toBe(0)
        expect(getMessageWindowState(ids[6]).messages.map((m) => m.seq)).toEqual([1])
        ids.forEach(clearMessageWindow)
    })
})
