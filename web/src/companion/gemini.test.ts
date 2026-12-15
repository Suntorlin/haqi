import { describe, expect, it, vi, afterEach } from 'vitest'
import { connectGemini, isWorkspace } from './gemini'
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
    const fetch = vi.fn(async () => Response.json({ name: 'auth_tokens/example' }))
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('WebSocket', Wire)
    return { events, channel, controller, fetch }
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

async function login(key?: string) {
    const f = fixture()
    const previous = Wire.current
    const pending = connectGemini(f.channel, f.events, f.controller.signal, key)
    await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(Wire.current).not.toBe(previous))
    const socket = Wire.current
    socket.onopen?.()
    socket.packet({ setupComplete: {} })
    return { ...f, call: await pending, socket }
}

describe('Gemini adapter protocol (offline)', () => {
    it('exchanges a BYOK via header only and sends 16 kHz PCM, never a record or the key over the voice channel', async () => {
        const { socket, fetch, call, events, channel } = await login('temporary-example')
        try {
            expect(fetch).toHaveBeenCalledWith('https://generativelanguage.googleapis.com/v1beta/auth_tokens', expect.objectContaining({
                headers: expect.objectContaining({ 'x-goog-api-key': 'temporary-example' }), credentials: 'omit'
            }))
            expect(socket.url).not.toContain('temporary-example')
            const setup = JSON.parse(socket.sent[0]).setup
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
        const { socket, fetch, call, events, channel, controller } = await login()
        expect(fetch).toHaveBeenCalledWith('/api/voice/live-token', expect.any(Object))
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
        await expect(connectGemini(channel, events, controller.signal)).rejects.toMatchObject({ issue: 'cloudLimit' })
        expect(events.question).not.toHaveBeenCalled()
    })
    it('routes sensitive questions to the local work adapter', () => {
        for (const q of ['帮我创建任务', '依据呢？', '检查会话', '有什么能力', '暂停第二位员工', '别动', '确认']) {
            expect(isWorkspace(q), q).toBe(true)
        }
        expect(isWorkspace('用一句话讲讲潮汐')).toBe(false)
    })
})
