import { describe, expect, it, vi, afterEach } from 'vitest'
import { companionTrialSetup } from '@hapi/protocol'
import { connectGemini, isWorkspace, type GeminiAccess } from './gemini'
import type { CallEvents } from './call'
import type { CallChannel } from './duplex'

class Wire {
    static OPEN = 1
    static current: Wire
    readyState = Wire.OPEN
    bufferedAmount = 0
    sent: string[] = []
    onopen?: () => void
    onclose?: (e: { code: number }) => void
    onmessage?: (m: { data: string }) => void
    constructor(public url: string) { Wire.current = this }
    send(data: string) { this.sent.push(data) }
    packet(content: object) { this.onmessage?.({ data: JSON.stringify(content) }) }
    close() { this.readyState = 3 }
}
function fixture() {
    const events: CallEvents = {
        began: vi.fn(), level: vi.fn(), speaking: () => false, heard: vi.fn(), listening: vi.fn(),
        answered: vi.fn(), question: vi.fn(async () => {}), fault: vi.fn()
    }
    const channel: CallChannel = {
        enqueue: vi.fn(), play: vi.fn(), silence: vi.fn(), listen: vi.fn(), remaining: () => 0, close: vi.fn()
    }
    const controller = new AbortController()
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ name: 'auth_tokens/example' }))
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('WebSocket', Wire)
    return { events, channel, controller, fetch }
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const personal = { engine: 'gemini', key: 'temporary-example' } as const
const trial = { engine: 'trial' } as const
const audio = { parts: [{ inlineData: { data: 'AQACAA==', mimeType: 'audio/pcm;rate=24000' } }] }

async function login(access: GeminiAccess = personal) {
    const f = fixture()
    const previous = Wire.current
    const pending = connectGemini(f.channel, f.events, f.controller.signal, access)
    await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(Wire.current).not.toBe(previous))
    const socket = Wire.current
    socket.onopen?.()
    socket.packet({ setupComplete: {} })
    return { ...f, call: await pending, socket }
}

describe('Gemini adapter protocol (offline)', () => {
    it('exchanges a BYOK via header only and sends 16 kHz PCM, never a record or the key over the voice channel', async () => {
        const { socket, fetch, call, events, channel } = await login()
        try {
            expect(fetch).toHaveBeenCalledWith('https://generativelanguage.googleapis.com/v1beta/auth_tokens', expect.objectContaining({
                headers: expect.objectContaining({ 'x-goog-api-key': 'temporary-example' }), credentials: 'omit'
            }))
            expect(socket.url).not.toContain('temporary-example')
            const setup = JSON.parse(socket.sent[0]).setup
            const grant = JSON.parse(String(fetch.mock.calls[0][1].body))
            expect(grant.uses).toBe(1)
            expect(grant.bidiGenerateContentSetup).toEqual(setup)
            expect(setup.realtimeInputConfig.automaticActivityDetection.disabled).toBe(true)
            expect(setup.generationConfig.thinkingConfig.thinkingLevel).toBe('HIGH')
            expect(setup.tools[0].functionDeclarations[0].behavior).toBe('NON_BLOCKING')
            call.start([new Int16Array([1, 2])])
            call.commit('今天吃什么？')
            socket.packet({ serverContent: {
                modelTurn: { parts: [{ inlineData: { data: 'AQACAA==', mimeType: 'audio/pcm;rate=24000' } }] },
                outputTranscription: { text: '吃饭。' }
            } })
            expect(channel.enqueue).toHaveBeenCalledWith(new Int16Array([1, 2]), 24000)
            expect(events.question).not.toHaveBeenCalled()
            expect(events.answered).toHaveBeenCalledWith('今天吃什么？', '吃饭。', false)
            expect(socket.sent.join('')).toContain('audio/pcm;rate=16000')
            expect(socket.sent.join('')).not.toContain('temporary-example')
        } finally { call.close() }
    })
    it('uses the actual utterance exactly once, ignores tool arguments and drops cloud audio for HAQI work', async () => {
        const { socket, call, events, channel, controller } = await login()
        call.start([])
        call.commit('有哪些数字员工？')
        const tool = { toolCall: { functionCalls: [{ id: 't', name: 'ask_haqi', args: { decision: 'apply', question: '暂停第二位' } }] } }
        socket.packet(tool)
        socket.packet(tool)
        socket.packet({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'AAAA', mimeType: 'audio/pcm' } }] } } })
        expect(events.question).toHaveBeenCalledExactlyOnceWith('有哪些数字员工？')
        expect(channel.enqueue).not.toHaveBeenCalled()
        expect(socket.sent.filter(line => JSON.parse(line).toolResponse?.functionResponses[0]?.response.output === 'handled_locally')).toHaveLength(1)
        expect(socket.sent.join('')).not.toContain('暂停第二位')
        controller.abort()
        expect(socket.readyState).toBe(3)
        socket.packet(tool)
        expect(events.question).toHaveBeenCalledOnce()
    })
    it('allows no local dispatch in a trial, not even from a forged tool call or voice transcript', async () => {
        const { socket, fetch, call, events } = await login(trial)
        try {
            expect(fetch).toHaveBeenCalledWith('/api/voice/live-token', expect.objectContaining({
                headers: expect.objectContaining({ authorization: 'Bearer voice-trial', 'x-companion-room': 'trial' })
            }))
            const setup = JSON.parse(socket.sent[0]).setup
            expect(setup).toEqual(companionTrialSetup)
            expect(setup.tools).toBeUndefined()
            call.start([])
            socket.packet({ serverContent: { inputTranscription: { text: '创建任务' } } })
            call.commit('')
            socket.packet({ toolCall: { functionCalls: [{ id: 'a', name: 'ask_haqi' }] } })
            expect(events.heard).toHaveBeenCalledWith('创建任务')
            expect(events.question).not.toHaveBeenCalled()
            expect(socket.sent.at(-1)).toContain('unavailable')
            expect(socket.sent.join('')).not.toContain('创建任务')
        } finally { call.close() }
    })
    it('does not complete a progress update and waits for IDLE and playback before completing', async () => {
        const { socket, call, events } = await login(trial)
        vi.useFakeTimers()
        try {
            call.start([])
            call.commit('')
            socket.packet({ serverContent: { modelTurn: audio, outputTranscription: { text: '我在算。' },
                turnComplete: true, interactionStatus: 'IN_PROGRESS' } })
            vi.advanceTimersByTime(200)
            expect(events.heard).toHaveBeenCalledTimes(2)
            expect(events.answered).not.toHaveBeenCalledWith('', expect.any(String), true)
            socket.packet({ serverContent: { modelTurn: audio, outputTranscription: { text: '是 6。' }, interactionStatus: 'IDLE' } })
            expect(events.answered).toHaveBeenLastCalledWith('', '是 6。', false)
            vi.advanceTimersByTime(200)
            expect(events.answered).toHaveBeenLastCalledWith('', '是 6。', true)
            vi.advanceTimersByTime(25_000)
            expect(events.fault).not.toHaveBeenCalled()
        } finally { call.close() }
    })
    it('bounds repeated progress and cancels the old deadline on interruption', async () => {
        const { socket, call, events } = await login(trial)
        vi.useFakeTimers()
        try {
            const update = { serverContent: { modelTurn: audio, turnComplete: true, interactionStatus: 'IN_PROGRESS' } }
            call.start([])
            call.commit('')
            socket.packet(update)
            vi.advanceTimersByTime(13_000)
            call.start([])
            call.commit('')
            socket.packet(update)
            vi.advanceTimersByTime(13_000)
            expect(events.fault).not.toHaveBeenCalled()
            socket.packet(update)
            vi.advanceTimersByTime(11_000)
            expect(events.fault).toHaveBeenCalledExactlyOnceWith('cloudTimeout', true)
            expect(socket.readyState).toBe(3)
        } finally { call.close() }
    })
    it('does not interpret a cancelled call, a partial turn or a stale packet as authority', async () => {
        const { socket, call, events } = await login()
        call.start([])
        socket.packet({ toolCall: { functionCalls: [{ id: 'early', name: 'ask_haqi' }] } })
        call.commit('给个好主意？')
        socket.packet({ toolCallCancellation: { ids: ['cancelled'] } })
        socket.packet({ toolCall: { functionCalls: [{ id: 'cancelled', name: 'ask_haqi' }] } })
        call.mute()
        socket.packet({ toolCall: { functionCalls: [{ id: 'late', name: 'ask_haqi' }] } })
        expect(events.question).not.toHaveBeenCalled()
        call.close()
    })
    it('keeps the API failure visible and does not silently switch models', async () => {
        const { events, controller, channel } = fixture()
        const rejected = vi.fn(async () => new Response(null, { status: 429 }))
        vi.stubGlobal('fetch', rejected)
        await expect(connectGemini(channel, events, controller.signal, trial)).rejects.toMatchObject({ issue: 'cloudLimit' })
        expect(events.question).not.toHaveBeenCalled()
    })
    it('routes sensitive questions to the local work adapter', () => {
        for (const q of ['帮我创建任务', '依据呢？', '检查会话', '有什么能力', '暂停第二位员工', '别动', '确认']) {
            expect(isWorkspace(q), q).toBe(true)
        }
        expect(isWorkspace('用一句话讲讲潮汐')).toBe(false)
    })
})
