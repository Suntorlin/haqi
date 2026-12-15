import { companionLiveGrant, companionLiveSetup, companionRealtimeSetup, companionTrialSetup } from '@hapi/protocol'
import { AudioError } from './audio'
import type { CallEvents } from './call'
import type { CallChannel } from './duplex'
import { isWorkspace, keepOnDevice } from './dialogue'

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
    submitTrial: (words: string, frames: readonly Int16Array[]) => void
    start: (frames: readonly Int16Array[]) => void
    input: (pcm: Int16Array) => void
    commit: (question: string) => void
    discard: () => void
    mute: () => void
    close: () => void
}

const google = 'generativelanguage.googleapis.com'
export type GeminiAccess =
    | { engine: 'gemini'; key: string }
    | { engine: 'trial'; input?: 'audio' | 'text' }
    | { engine: 'realtime' }

async function ticket(access: GeminiAccess, signal: AbortSignal) {
    // BYOK goes directly to Google in an HTTP header; the long-lived key is not
    // in the WebSocket URL. Managed mode obtains a short, single-use grant.
    const key = access.engine === 'gemini' ? access.key : undefined
    if (access.engine === 'gemini' && !key) throw new AudioError('cloudFailed')
    const response = await fetch(key ? 'https://' + google + '/v1beta/auth_tokens' : '/api/voice/live-token', {
        method: 'POST', signal, redirect: 'error', credentials: key ? 'omit' : 'same-origin',
        headers: key ? { 'content-type': 'application/json', 'x-goog-api-key': key }
            : { 'content-type': 'application/json', 'x-companion-room': access.engine, authorization: 'Bearer voice-trial' },
        body: JSON.stringify(key ? companionLiveGrant(companionLiveSetup) : {})
    })
    if (!key && response.status === 410) throw new AudioError('trialExpired')
    if (response.status === 429) throw new AudioError('cloudLimit')
    if (!response.ok) throw new AudioError('cloudFailed')
    const { name } = await response.json()
    if (typeof name !== 'string' || !name.startsWith('auth_tokens/') || name.length > 8192) throw new AudioError('cloudFailed')
    return name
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
    channel: CallChannel, events: CallEvents, signal: AbortSignal, access: GeminiAccess
): Promise<GeminiConnection> {
    // Both managed rooms use a constrained, tool-free grant. Only the
    // separate bring-your-own-key mode can ever request a local handoff.
    const trial = access.engine !== 'gemini'
    const setup = access.engine === 'realtime' ? companionRealtimeSetup : trial ? companionTrialSetup : companionLiveSetup
    const name = await ticket(access, signal)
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
    let hasAudio = false
    let idle = false
    let replyTimer: ReturnType<typeof setTimeout> | undefined
    let progressTimer: ReturnType<typeof setTimeout> | undefined
    let pauseTimer: ReturnType<typeof setTimeout> | undefined
    let upload: ReturnType<typeof setTimeout> | undefined
    const cancelIds = new Set<string>()
    const callbacks = new Set<string>()
    const decoder = new TextDecoder()
    const lifetime = setTimeout(() => events.fault('disconnected', true), 590000)
    return new Promise<GeminiConnection>((resolve, reject) => {
        function clearTimers() {
            clearTimeout(replyTimer)
            clearTimeout(progressTimer)
            clearTimeout(pauseTimer)
            clearTimeout(upload)
            upload = undefined
            progressTimer = undefined
        }
        function timeout() {
            if (closed || !active || local) return
            events.fault('cloudTimeout', true)
            close()
        }
        function close() {
            if (closed) return
            closed = true
            live = false
            clearTimers()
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
            if (trial || !question || local || !active) return
            clearTimers()
            channel.silence()
            local = true
            void events.question(question)
        }
        function mute() {
            active = false
            if (upload !== undefined) send({ realtimeInput: { activityEnd: {} } })
            clearTimers()
            channel.silence()
        }
        function discard() {
            mute()
            send({ realtimeInput: { activityEnd: {} } })
        }
        function start(frames: readonly Int16Array[]) {
            clearTimers()
            channel.silence()
            active = false
            idle = hasAudio = false
            local = false
            response = question = ''
            send({ realtimeInput: { activityStart: {} } })
            for (const frame of frames) input(frame)
        }
        function commit(words: string) {
            active = true
            question = words
            send({ realtimeInput: { activityEnd: {} } })
            if (!trial && isWorkspace(words)) handoff()
            else {
                events.heard(question)
                replyTimer = setTimeout(timeout, 24000)
            }
        }
        function submitTrial(words: string, frames: readonly Int16Array[]) {
            if (access.engine !== 'trial' || closed || !frames.length || keepOnDevice(words)) return
            if (access.input === 'text') {
                // The fast room explicitly opts into sending the checked text.
                // Use realtime input, never a system message or a tool result.
                start([])
                send({ realtimeInput: { text: words } })
                commit(words)
                return
            }
            start([])
            // The microphone is not attached to this socket. Only a locally
            // cleared recording can be drained. Do not overrun a mobile socket.
            let index = 0
            const until = Date.now() + 10_000
            const drain = () => {
                if (closed) return
                if (Date.now() >= until) return failure()
                while (!closed && index < frames.length && socket.bufferedAmount < 64_000) {
                    // The recording is already complete. Batch 100 ms instead of
                    // wrapping every 20 ms frame in a separate JSON message.
                    const part = frames.slice(index, index + 5)
                    const joined = new Int16Array(part.reduce((n, f) => n + f.length, 0))
                    let offset = 0
                    for (const frame of part) { joined.set(frame, offset); offset += frame.length }
                    input(joined)
                    index += part.length
                }
                if (closed) return
                if (index < frames.length) upload = setTimeout(drain, 10)
                else {
                    upload = undefined
                    commit(words)
                }
            }
            drain()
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
                    resolve({ input, start, commit, submitTrial, discard, mute, close })
                }
                const content = packet.serverContent
                for (const id of packet.toolCallCancellation?.ids ?? []) cancelIds.add(id)
                for (const fn of packet.toolCall?.functionCalls ?? []) {
                    if (!fn.id || callbacks.has(fn.id) || cancelIds.has(fn.id)) continue
                    callbacks.add(fn.id)
                    const allowed = !trial && fn.name === 'ask_haqi' && active && Boolean(question)
                    if (allowed) handoff()
                    send({ toolResponse: { functionResponses: [{
                        id: fn.id, name: fn.name,
                        response: { output: allowed ? 'handled_locally' : 'unavailable' }
                    }] } })
                }
                if (!content || local || closed || !active) return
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
                    clearTimeout(pauseTimer)
                    hasAudio ||= audio
                    if (hasAudio) events.answered(question, response.trim(), false)
                    clearTimeout(replyTimer)
                    replyTimer = setTimeout(timeout, 24000)
                }
                // Only the MINIMAL room can finish without an explicit IDLE.
                // A spoken progress update is not the final answer.
                if (content.interactionStatus === 'IDLE' ||
                    (access.engine === 'realtime' && !content.interactionStatus && content.turnComplete)) idle = true
                if (idle && hasAudio) {
                    clearTimers()
                    replyTimer = setTimeout(() => {
                        if (active && !local && !closed) {
                            active = false
                            events.answered(question, response.trim(), true)
                        }
                    }, 120 + channel.remaining() * 1000)
                } else if (content.turnComplete && !idle) {
                    // Progress-only speech must not reset this absolute deadline.
                    progressTimer ??= setTimeout(timeout, 24000)
                    clearTimeout(pauseTimer)
                    pauseTimer = setTimeout(() => events.heard(question), 100 + channel.remaining() * 1000)
                    response = ''
                }
            } catch { failure() }
        }
    })
}
