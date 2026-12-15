import { companionArea } from '@hapi/protocol'
import { AudioError } from './audio'
import type { CallEvents } from './call'
import type { CallChannel } from './duplex'
import { localReply } from './dialogue'

// No URL, record, free-form command, proposed identifier or tool arguments are exposed.
export const setup = {
    model: 'models/gemini-4-live',
    generationConfig: {
        responseModalities: ['AUDIO'],
        thinkingConfig: { thinkingLevel: 'HIGH' },
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } }
    },
    systemInstruction: { parts: [{ text:
        '你是小哈。说简洁自然的普通话，默认一句话，用户要细节再展开。听到改口以最后一句为准。' +
        '涉及 HAQI、Mate、工作记录、会话、任务、数字员工、定时、设备或操作都调用 ask_haqi。' +
        '只有本机工作区能显示并朗读结果。不要复述工作内容、猜测状态、代为确认或宣称成功。' +
        '收到 handled_locally 后不要说话。闲聊和知识问题用自己的话直接回答。'
    }] },
    outputAudioTranscription: {},
    realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
    tools: [{ functionDeclarations: [{
        name: 'ask_haqi', behavior: 'NON_BLOCKING',
        description: 'Hand the current spoken request to the authenticated HAQI session. The device displays the result.'
    }] }]
}

type Packet = {
    setupComplete?: object
    goAway?: object
    error?: { code?: number }
    serverContent?: {
        interrupted?: boolean
        outputTranscription?: { text?: string }
        modelTurn?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] }
        turnComplete?: boolean
        interactionStatus?: string
    }
    toolCall?: { functionCalls?: { id?: string; name?: string }[] }
    toolCallCancellation?: { ids?: string[] }
}

export type GeminiConnection = {
    start: (frames: readonly Int16Array[]) => void
    input: (pcm: Int16Array) => void
    commit: (question: string) => void
    discard: () => void
    mute: () => void
    close: () => void
}

const google = 'generativelanguage.googleapis.com'
async function ticket(key: string | undefined, signal: AbortSignal) {
    // BYOK goes directly to Google in an HTTP header; the long-lived key is not
    // in the WebSocket URL. Managed mode obtains a short, single-use grant.
    const response = await fetch(key ? 'https://' + google + '/v1beta/auth_tokens' : '/api/voice/live-token', {
        method: 'POST', signal, redirect: 'error', credentials: key ? 'omit' : 'same-origin',
        headers: key ? { 'content-type': 'application/json', 'x-goog-api-key': key }
            : { 'content-type': 'application/json', 'x-companion-room': 'preview', authorization: 'Bearer voice-personal' },
        body: JSON.stringify(key ? {
            uses: 1,
            expireTime: new Date(Date.now() + 600000).toISOString(),
            newSessionExpireTime: new Date(Date.now() + 60000).toISOString()
        } : {})
    })
    if (response.status === 429) throw new AudioError('cloudLimit')
    if (!response.ok) throw new AudioError('cloudFailed')
    const { name } = await response.json()
    if (typeof name !== 'string' || !name.startsWith('auth_tokens/') || name.length > 8192) throw new AudioError('cloudFailed')
    return name
}

export function isWorkspace(words: string) {
    return Boolean(companionArea(words)) || localReply(words) !== undefined ||
        /haqi|mate|session|哈气|会话|任务|员工|定时|在跑|待办|待确认|在线|审批|第.{1,3}(项|位|个|条)|依据|你怎么知道|刚才那|有没有成功|执行|接管|撤回|取消|别动|先别|机械臂/i.test(words)
}

function pcmData(data: string) {
    const raw = atob(data)
    if (raw.length % 2 || raw.length > 480000) throw Error('Invalid audio')
    const bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
    return new Int16Array(bytes.buffer)
}

// Only a locally captured and completed utterance can be delegated. Treat function
// arguments and cloud metadata as untrusted. Never send a receipt back to Google.
export async function connectGemini(
    channel: CallChannel, events: CallEvents, signal: AbortSignal, key?: string
): Promise<GeminiConnection> {
    const name = await ticket(key, signal)
    signal.throwIfAborted()
    const url = 'wss://' + google + '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained'
    const socket = new WebSocket(url + '?access_token=' + encodeURIComponent(name))
    socket.binaryType = 'arraybuffer'
    let live = false
    let closed = false
    let question = ''
    let response = ''
    let local = false
    let active = false
    let replyTimer: ReturnType<typeof setTimeout> | undefined
    const cancelIds = new Set<string>()
    const callbacks = new Set<string>()
    const decoder = new TextDecoder()
    const lifetime = setTimeout(() => events.fault('disconnected', true), 590000)
    return new Promise<GeminiConnection>((resolve, reject) => {
        function close() {
            if (closed) return
            closed = true
            live = false
            clearTimeout(replyTimer)
            clearTimeout(lifetime)
            signal.removeEventListener('abort', close)
            socket.onmessage = socket.onclose = socket.onerror = socket.onopen = null
            socket.close()
            reject(new AudioError('cloudFailed'))
        }
        function failure(quota = false) {
            if (closed) return
            if (live) events.fault(quota ? 'cloudLimit' : 'disconnected', true)
            else reject(new AudioError(quota ? 'cloudLimit' : 'cloudFailed'))
            close()
        }
        function send(message: object) {
            if (closed) return
            if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 128000) { failure(); return }
            try { socket.send(JSON.stringify(message)) } catch { failure() }
        }
        function input(samples: Int16Array) {
            const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)
            send({ realtimeInput: { audio: {
                mimeType: 'audio/pcm;rate=16000',
                data: btoa(String.fromCharCode(...bytes))
            } } })
        }
        function handoff() {
            if (!question || local || !active) return
            clearTimeout(replyTimer)
            channel.silence()
            local = true
            void events.question(question)
        }
        function mute() {
            active = false
            clearTimeout(replyTimer)
            channel.silence()
        }
        function discard() {
            mute()
            send({ realtimeInput: { activityEnd: {} } })
        }
        function start(frames: readonly Int16Array[]) {
            clearTimeout(replyTimer)
            channel.silence()
            active = false
            local = false
            response = question = ''
            send({ realtimeInput: { activityStart: {} } })
            for (const frame of frames) input(frame)
        }
        function commit(words: string) {
            active = true
            question = words
            events.heard(question)
            send({ realtimeInput: { activityEnd: {} } })
            if (isWorkspace(words)) handoff()
            else replyTimer = setTimeout(() => failure(), 24000)
        }
        signal.addEventListener('abort', close, { once: true })
        socket.onopen = () => send({ setup })
        socket.onerror = () => failure()
        socket.onclose = event => failure(event.code === 1013)
        socket.onmessage = message => {
            try {
                const packet: Packet = JSON.parse(typeof message.data === 'string' ? message.data : decoder.decode(message.data))
                if (packet.error || packet.goAway) return failure(packet.error?.code === 429)
                if (packet.setupComplete && !live) {
                    live = true
                    resolve({ input, start, commit, discard, mute, close })
                }
                const content = packet.serverContent
                for (const id of packet.toolCallCancellation?.ids ?? []) cancelIds.add(id)
                for (const fn of packet.toolCall?.functionCalls ?? []) {
                    if (!fn.id || callbacks.has(fn.id) || cancelIds.has(fn.id)) continue
                    callbacks.add(fn.id)
                    const allowed = fn.name === 'ask_haqi' && active && Boolean(question)
                    if (allowed) handoff()
                    send({ toolResponse: { functionResponses: [{
                        id: fn.id, name: fn.name,
                        response: { output: allowed ? 'handled_locally' : 'unavailable' }
                    }] } })
                }
                if (!content || !active || local || closed) return
                if (content.interrupted) {
                    channel.silence()
                    response = ''
                    return
                }
                const text = content.outputTranscription?.text
                if (typeof text === 'string') response = (response + text).slice(0, 1600)
                let audio = false
                for (const part of content.modelTurn?.parts ?? []) {
                    const binary = part.inlineData
                    if (!binary?.data || !binary.mimeType?.startsWith('audio/pcm')) continue
                    channel.enqueue(pcmData(binary.data), 24000)
                    audio = true
                }
                if (text || audio) {
                    events.answered(question, response, false)
                    clearTimeout(replyTimer)
                    replyTimer = setTimeout(() => failure(), 30000)
                }
                if ((content.turnComplete && content.interactionStatus !== 'IN_PROGRESS') || content.interactionStatus === 'IDLE') {
                    clearTimeout(replyTimer)
                    replyTimer = setTimeout(() => {
                        if (active && !local && !closed) {
                            active = false
                            events.answered(question, response, true)
                        }
                    }, 80 + channel.remaining() * 1000)
                }
            } catch { failure() }
        }
    })
}
