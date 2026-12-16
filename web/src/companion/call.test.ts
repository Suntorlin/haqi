import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Carry } from './cerebellum'

type Lost = (carry: Carry, quota: boolean) => void
const connects: { carry?: Carry; onLost: Lost; close: ReturnType<typeof vi.fn>; detach: ReturnType<typeof vi.fn> }[] = []
let failConnect = false
const channels: { listen: (f: (s: Int16Array) => void) => void; frame?: (s: Int16Array) => void; close: ReturnType<typeof vi.fn> }[] = []

vi.mock('./duplex', async importOriginal => ({
    ...await importOriginal<typeof import('./duplex')>(),
    openChannel: vi.fn(async () => {
        const channel = {
            enqueue: vi.fn(), silence: vi.fn(), remaining: () => 0, close: vi.fn(),
            listen(f: (s: Int16Array) => void) { channel.frame = f }
        } as { listen: (f: (s: Int16Array) => void) => void; frame?: (s: Int16Array) => void; close: ReturnType<typeof vi.fn>; enqueue: unknown; silence: unknown; remaining: () => number }
        channels.push(channel)
        return channel
    })
}))
vi.mock('./cerebellum', () => ({
    connectCerebellum: vi.fn(async (_c: unknown, _e: unknown, _s: unknown, _b: unknown, options: { carry?: Carry; onLost: Lost }) => {
        if (failConnect) throw Error('down')
        const entry = {
            carry: options.carry, onLost: options.onLost, close: vi.fn(),
            detach: vi.fn((): Carry => ({ callId: 'call-1', tail: [], mailbox: [], waiting: [] }))
        }
        connects.push(entry)
        return { start: vi.fn(), input: vi.fn(), commit: vi.fn(), discard: vi.fn(), mute: vi.fn(), close: entry.close, detach: entry.detach }
    })
}))

const { VoiceCall } = await import('./call')

function rig() {
    const page = { hidden: false, online: true }
    const events = {
        began: vi.fn(), level: vi.fn(), speaking: () => false, heard: vi.fn(), listening: vi.fn(),
        answered: vi.fn(), question: vi.fn(async () => {}), fault: vi.fn(), reconnecting: vi.fn()
    }
    const brain = { ask: vi.fn(), wait: vi.fn(), cancel: vi.fn(), end: vi.fn() }
    const call = new VoiceCall({ engine: 'brain', brain }, events, { hidden: () => page.hidden, online: () => page.online })
    // A live microphone delivers frames all the time, unless the page is frozen.
    const mic = setInterval(() => { if (!page.hidden) channels.at(-1)?.frame?.(new Int16Array(320)) }, 500)
    return { call, events, page, brain, stopMic: () => clearInterval(mic) }
}
const carry: Carry = { callId: 'call-1', tail: [{ q: '你好', a: '你好呀' }], mailbox: [], waiting: [{ question: 'q', consult: 'c1', version: 2, steps: 1 }] }

afterEach(() => { vi.useRealTimers(); connects.length = 0; channels.length = 0; failConnect = false })

describe('a call that stays up', () => {
    it('reconnects a dropped Gemini connection with the same call, keeps the microphone, gives up after five tries', async () => {
        vi.useFakeTimers()
        const { call, events } = rig()
        await call.open()
        connects[0].onLost(carry, false)
        expect(events.reconnecting).toHaveBeenLastCalledWith(true)
        await vi.advanceTimersByTimeAsync(600)
        expect(connects).toHaveLength(2)
        expect(connects[1].carry).toBe(carry)
        expect(events.reconnecting).toHaveBeenLastCalledWith(false)
        expect(channels).toHaveLength(1)
        failConnect = true
        connects[1].onLost(carry, false)
        await vi.advanceTimersByTimeAsync(40_000)
        expect(connects).toHaveLength(2)
        expect(events.fault).toHaveBeenCalledWith('disconnected', true)
        call.close()
    })

    it('waits while offline without spending its tries; a quota error ends the call', async () => {
        vi.useFakeTimers()
        const { call, events, page } = rig()
        await call.open()
        page.online = false
        connects[0].onLost(carry, false)
        await vi.advanceTimersByTimeAsync(60_000)
        expect(connects).toHaveLength(1)
        page.online = true
        await vi.advanceTimersByTimeAsync(600)
        expect(connects).toHaveLength(2)
        connects[1].onLost(carry, true)
        expect(events.fault).toHaveBeenCalledWith('cloudLimit', true)
        call.close()
    })

    it('a silent microphone in the background is a frozen page: wait; back in front, reopen both with the call', async () => {
        vi.useFakeTimers()
        const { call, events, page, stopMic } = rig()
        await call.open()
        // The phone freezes the page: this microphone never delivers again.
        page.hidden = true
        stopMic()
        await vi.advanceTimersByTimeAsync(10_000)
        expect(channels).toHaveLength(1)
        expect(events.fault).not.toHaveBeenCalled()
        page.hidden = false
        await vi.advanceTimersByTimeAsync(1600)
        expect(connects[0].detach).toHaveBeenCalledOnce()
        expect(channels[0].close).toHaveBeenCalled()
        expect(channels).toHaveLength(2)
        expect(connects).toHaveLength(2)
        expect(connects[1].carry?.callId).toBe('call-1')
        call.close()
    })

    it('hanging up between connections still releases the brain requests', async () => {
        vi.useFakeTimers()
        const { call, brain } = rig()
        await call.open()
        connects[0].onLost(carry, false)
        call.close()
        expect(brain.end).toHaveBeenCalledWith('call-1')
        await vi.advanceTimersByTimeAsync(5000)
        expect(connects).toHaveLength(1)
    })
})
