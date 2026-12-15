import type { CompanionReply } from '@hapi/protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CallEvents } from './call'
import { CompanionSession, type MediaPort } from './session'

let events: CallEvents
const speak = vi.fn(async (_text: string, _signal: AbortSignal, start: () => void) => { start() })
vi.mock('./call', () => ({
    VoiceCall: class {
        options: unknown
        constructor(_api: unknown, options: unknown, e: CallEvents) { this.options = options; events = e }
        async open() { events.listening() }
        close() {}
        mute() {}
        speak = speak
    }
}))

function rig() {
    let answer!: (reply: CompanionReply) => void
    const askCompanion = vi.fn((_q: string, _h: unknown, signal: AbortSignal) => new Promise<CompanionReply>((resolve, reject) => {
        answer = resolve
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }))
    const api = {
        askCompanion, resolveCompanion: vi.fn(), getTasks: vi.fn(async () => ({ tasks: [] })), getSessions: vi.fn(async () => ({ sessions: [] })),
        getTask: vi.fn(), getSession: vi.fn(), getDictationStatus: vi.fn(async () => ({ available: true })), transcribeAudio: vi.fn()
    }
    const media: MediaPort = { capture: vi.fn(), speak: vi.fn(), visible: () => true }
    const room = new CompanionSession(api as never, { kind: 'overview' }, media)
    return { room, askCompanion, answer: (r: CompanionReply) => answer(r) }
}

afterEach(() => { vi.clearAllMocks() })

describe('call: a sound during a lookup', () => {
    it('noise keeps the lookup alive; the answer shows without talking over the caller', async () => {
        const { room, askCompanion, answer } = rig()
        await room.startCall({ engine: 'local', speech: vi.fn() })
        void events.question('讲个笑话')
        await vi.waitFor(() => expect(askCompanion).toHaveBeenCalledOnce())
        const signal = askCompanion.mock.calls[0][2]
        events.began()
        events.fault('silent', false)
        expect(signal.aborted).toBe(false)
        expect(room.snapshot().issue).toBeUndefined()
        answer({ text: '好的，一个笑话。' })
        await vi.waitFor(() => expect(room.snapshot().turn?.answer.text).toBe('好的，一个笑话。'))
        // The noise is over; this answer may be spoken.
        expect(speak).toHaveBeenCalledOnce()
        room.endCall()
    })

    it('a sound that becomes a new sentence replaces the old lookup', async () => {
        const { room, askCompanion } = rig()
        await room.startCall({ engine: 'local', speech: vi.fn() })
        void events.question('讲个笑话')
        await vi.waitFor(() => expect(askCompanion).toHaveBeenCalledOnce())
        const first = askCompanion.mock.calls[0][2]
        events.began()
        expect(first.aborted).toBe(false)
        void events.question('算了，讲个故事')
        await vi.waitFor(() => expect(askCompanion).toHaveBeenCalledTimes(2))
        expect(first.aborted).toBe(true)
        room.endCall()
    })

    it('while the caller is still talking, a returned answer is shown but not spoken', async () => {
        const { room, askCompanion, answer } = rig()
        await room.startCall({ engine: 'local', speech: vi.fn() })
        void events.question('讲个笑话')
        await vi.waitFor(() => expect(askCompanion).toHaveBeenCalledOnce())
        events.began()
        answer({ text: '好的，一个笑话。' })
        await vi.waitFor(() => expect(room.snapshot().turn?.answer.text).toBe('好的，一个笑话。'))
        expect(speak).not.toHaveBeenCalled()
        room.endCall()
    })
})
