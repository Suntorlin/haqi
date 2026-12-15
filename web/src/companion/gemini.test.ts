import { describe, expect, it, vi, afterEach } from 'vitest'
import { companionRealtimeSetup, companionTrialSetup } from '@hapi/protocol'
import { connectGemini, type GeminiAccess } from './gemini'
import { isWorkspace, keepOnDevice } from './dialogue'
import { VoiceCall, type CallEvents } from './call'
import * as duplex from './duplex'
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

function trialCall(preconnect = true) {
    const f = fixture()
    const previous = Wire.current
    let input: (samples: Int16Array) => void
    f.channel.listen = accept => { input = accept }
    vi.spyOn(duplex, 'openChannel').mockResolvedValue(f.channel)
    const getDictationStatus = vi.fn(async () => ({ available: true }))
    const transcribeAudio = vi.fn(async () => ({ text: '天空为什么是蓝的？' }))
    const call = new VoiceCall({ getDictationStatus, transcribeAudio }, {
        engine: 'trial', input: preconnect ? 'text' : 'audio', speech: vi.fn()
    }, f.events)
    async function openSocket() {
        await vi.waitFor(() => expect(Wire.current).not.toBe(previous))
        const socket = Wire.current
        socket.onopen?.()
        return socket
    }
    function say(words: string) {
        transcribeAudio.mockResolvedValueOnce({ text: words })
        for (let i = 0; i < 120; i++) input(new Int16Array(320).fill(i < 20 ? 3200 : 0))
    }
    return { ...f, call, say, openSocket, getDictationStatus }
}

describe('trial call connection timing', () => {
    it('never asks for a grant for work in the default trial, including follow-ups', async () => {
        const { call, events, fetch, say } = trialCall(false)
        try {
            await call.open()
            say('现在有多少会话？')
            await vi.waitFor(() => expect(events.question).toHaveBeenCalledOnce())
            say('天空为什么是蓝的？')
            await vi.waitFor(() => expect(events.question).toHaveBeenCalledTimes(2))
            expect(fetch).not.toHaveBeenCalled()
        } finally { call.close() }
    })
    it('does not connect if local dictation is unavailable', async () => {
        const { call, fetch, getDictationStatus } = trialCall()
        getDictationStatus.mockResolvedValue({ available: false })
        try {
            await expect(call.open()).rejects.toMatchObject({ issue: 'unsupported' })
            expect(fetch).not.toHaveBeenCalled()
        } finally { call.close() }
    })
    it('sends only setup until local clearance and closes on work without sending a turn', async () => {
        const { call, channel, events, fetch, say, openSocket } = trialCall()
        try {
            expect(fetch).not.toHaveBeenCalled()
            await call.open()
            const socket = await openSocket()
            socket.packet({ setupComplete: {} })
            socket.packet({ serverContent: { modelTurn: audio } })
            say('现在有多少会话？')
            await vi.waitFor(() => expect(events.question).toHaveBeenCalledOnce())
            expect(socket.readyState).toBe(3)
            expect(socket.sent.map(s => JSON.parse(s))).toEqual([{ setup: companionTrialSetup }])
            expect(channel.enqueue).not.toHaveBeenCalled()
            expect(events.fault).not.toHaveBeenCalled()
        } finally { call.close() }
    })
    it('shares one pending handshake but never uploads an interrupted question', async () => {
        const { call, events, fetch, say, openSocket } = trialCall()
        try {
            await call.open()
            const socket = await openSocket()
            say('天空为什么是蓝的？')
            await vi.waitFor(() => expect(events.heard).toHaveBeenCalledOnce())
            say('为什么会下雨？')
            await vi.waitFor(() => expect(events.heard).toHaveBeenCalledTimes(2))
            expect(socket.sent).toHaveLength(1)
            socket.packet({ setupComplete: {} })
            await vi.waitFor(() => expect(socket.sent.at(-1)).toContain('activityEnd'))
            expect(socket.sent.filter(s => s.includes('activityStart'))).toHaveLength(1)
            expect(socket.sent.slice(1).map(s => JSON.parse(s).realtimeInput)).toEqual([
                { activityStart: {} }, { text: '为什么会下雨？' }, { activityEnd: {} }
            ])
            expect(events.heard).toHaveBeenLastCalledWith('为什么会下雨？')
            expect(fetch).toHaveBeenCalledOnce()
        } finally { call.close() }
    })
    it('streams the isolated room during speech without a dictation API or a work port', async () => {
        const { events, channel, fetch } = fixture()
        let input!: (samples: Int16Array) => void
        channel.listen = accept => { input = accept }
        vi.spyOn(duplex, 'openChannel').mockResolvedValue(channel)
        const api = { getDictationStatus: vi.fn(), transcribeAudio: vi.fn() }
        const call = new VoiceCall(api, { engine: 'realtime', speech: vi.fn() }, events)
        const last = Wire.current
        const feed = (frames: number, value: number) => {
            for (let i = 0; i < frames; i++) input(new Int16Array(320).fill(value))
        }
        try {
            const ready = call.open()
            await vi.waitFor(() => expect(Wire.current).not.toBe(last))
            const socket = Wire.current
            socket.onopen?.()
            expect(events.listening).not.toHaveBeenCalled()
            socket.packet({ setupComplete: {} })
            await ready
            expect(JSON.parse(socket.sent[0]).setup).toEqual(companionRealtimeSetup)
            expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/voice/live-token', expect.objectContaining({
                headers: expect.objectContaining({ authorization: 'Bearer voice-trial', 'x-companion-room': 'realtime' })
            }))
            feed(12, 0)
            expect(socket.sent).toHaveLength(1)
            feed(20, 4200)
            expect(socket.sent.at(-1)).toContain('audio/pcm')
            feed(22, 0)
            feed(16, 4200)
            feed(24, 0)
            expect(socket.sent.join('')).not.toContain('activityEnd')
            feed(1, 0)
            expect(socket.sent.at(-1)).toContain('activityEnd')
            expect(socket.sent.filter(s => s.includes('activityStart'))).toHaveLength(1)
            socket.packet({ toolCall: { functionCalls: [{ id: 'fake', name: 'ask_haqi' }] } })
            socket.packet({ serverContent: { modelTurn: audio, outputTranscription: { text: '正常回复' }, turnComplete: true } })
            expect(channel.enqueue).toHaveBeenCalledOnce()
            await vi.waitFor(() => expect(events.answered).toHaveBeenLastCalledWith('', '正常回复', true))
            expect(api.getDictationStatus).not.toHaveBeenCalled()
            expect(api.transcribeAudio).not.toHaveBeenCalled()
            expect(events.question).not.toHaveBeenCalled()
            call.close()
            const count = socket.sent.length
            feed(50, 4200)
            expect(socket.sent).toHaveLength(count)
            expect(socket.readyState).toBe(3)
        } finally { call.close() }
    })
    it('cancels an in-flight setup and waiting audio on manual handoff', async () => {
        const { call, events, openSocket, say } = trialCall()
        try {
            await call.open()
            const socket = await openSocket()
            say('天空为什么是蓝的？')
            await vi.waitFor(() => expect(events.heard).toHaveBeenCalledOnce())
            call.useWorkspace()
            socket.packet({ setupComplete: {} })
            say('为什么会下雨？')
            await vi.waitFor(() => expect(events.question).toHaveBeenCalledOnce())
            expect(socket.readyState).toBe(3)
            expect(socket.sent).toHaveLength(1)
            expect(events.fault).not.toHaveBeenCalled()
        } finally { call.close() }
    })
    it.each([true, false])('defers a failed warm-up until needed (work: %s)', async work => {
        const { call, events, fetch, say } = trialCall()
        fetch.mockResolvedValueOnce(new Response(null, { status: 429 }))
        try {
            await call.open()
            await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
            expect(events.fault).not.toHaveBeenCalled()
            say(work ? '现在有多少会话？' : '为什么会下雨？')
            if (work) {
                await vi.waitFor(() => expect(events.question).toHaveBeenCalledOnce())
                expect(events.fault).not.toHaveBeenCalled()
            } else {
                await vi.waitFor(() => expect(events.fault).toHaveBeenCalledExactlyOnceWith('cloudLimit', true))
                expect(events.question).not.toHaveBeenCalled()
            }
            expect(fetch).toHaveBeenCalledOnce()
        } finally { call.close() }
    })
})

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
            expect(events.heard).not.toHaveBeenCalledWith('创建任务')
            expect(events.question).not.toHaveBeenCalled()
            expect(socket.sent.at(-1)).toContain('unavailable')
            expect(socket.sent.join('')).not.toContain('创建任务')
        } finally { call.close() }
    })
    it('refuses recognized work or sensitive speech before sending any audio', async () => {
        const { socket, call } = await login(trial)
        try {
            const pcm = [new Int16Array([11, 12])]
            for (const words of ['现在有多少会话？', '嗯，你不能查看哈记和 Meta 的数据吗？', '你连到 HAIQ 了吗',
                '我的邮箱是', '公司项目', '账号密码', '切到工作区', '你可以看我的数据吗', '有多少个绘画在工作']) {
                expect(keepOnDevice(words), words).toBe(true)
                call.submitTrial(words, pcm)
            }
            expect(socket.sent).toHaveLength(1)
            call.submitTrial('讲个关于小狗的故事', pcm)
            expect(socket.sent.map(s => Object.keys(JSON.parse(s).realtimeInput ?? {})[0])).toEqual([
                undefined, 'activityStart', 'audio', 'activityEnd'
            ])
            expect(socket.sent.join('')).not.toContain('小狗')
        } finally { call.close() }
    })
    it('batches a cleared recording without changing sample order or losing its tail', async () => {
        const { socket, call } = await login(trial)
        try {
            const frames = Array.from({ length: 12 }, (_, i) => Int16Array.of(i, -i))
            call.submitTrial('天空为什么是蓝的？', frames)
            const blocks = socket.sent.map(line => JSON.parse(line).realtimeInput?.audio?.data).filter(Boolean)
            expect(blocks).toHaveLength(3)
            const samples = blocks.flatMap(data => Array.from(new Int16Array(Uint8Array.from(atob(data), s => s.charCodeAt(0)).buffer)))
            expect(samples).toEqual(frames.flatMap(frame => Array.from(frame)))
        } finally { call.close() }
    })
    it('drops a queued recording if work takes over on a slow connection', async () => {
        const { socket, call } = await login(trial)
        vi.useFakeTimers()
        socket.bufferedAmount = 80_000
        call.submitTrial('天空为什么是蓝的？', [new Int16Array([1])])
        call.close()
        socket.bufferedAmount = 0
        vi.advanceTimersByTime(5000)
        expect(socket.sent.some(s => JSON.parse(s).realtimeInput?.audio)).toBe(false)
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
