import { AudioError, HOTWORDS, type AudioProblem } from './audio'
import { openChannel, SentenceGate, volume, type CallChannel } from './duplex'
import { keepOnDevice, normalizeSpeech } from './dialogue'
import type { VoicePort } from './session'
import type { GeminiAccess, GeminiConnection } from './gemini'

export type CallOptions = ({ engine: 'local' } | GeminiAccess) & {
    speech: (text: string, signal: AbortSignal) => Promise<ArrayBuffer>
    onWorkspace?: () => void
}

export type CallEvents = {
    listening: () => void
    level: (value: number) => void
    began: () => void
    caption?: (partial: string) => void
    question: (question: string) => Promise<void>
    heard: (text: string) => void
    answered: (question: string, answer: string, finished: boolean) => void
    fault: (problem: AudioProblem, fatal: boolean) => void
    speaking: () => boolean
}

export class VoiceCall {
    readonly controller = new AbortController()
    private channel?: CallChannel
    private gate?: SentenceGate
    private idle?: ReturnType<typeof setTimeout>
    private cloud?: GeminiConnection
    private dial?: AbortController
    private localOnly = false
    private watch?: ReturnType<typeof setTimeout>

    constructor(private api: VoicePort, readonly options: CallOptions, private events: CallEvents) {}

    private kicked = () => {
        clearTimeout(this.idle)
        this.idle = setTimeout(() => this.events.fault('silent', true), 90_000)
    }

    /** One-way for a call, including follow-ups without a workspace keyword.
     * A transition never depends on a cloud tool call or a cloud transcript. */
    useWorkspace() {
        if (this.options.engine !== 'trial' || this.localOnly) return
        this.localOnly = true
        this.dial?.abort()
        this.cloud?.close()
        this.cloud = undefined
        this.channel?.silence()
        this.options.onWorkspace?.()
    }

    private async trialReply(words: string, frames: readonly Int16Array[]) {
        if (!this.channel || this.localOnly || this.options.engine !== 'trial') return
        this.kicked()
        this.events.heard(words)
        const dial = this.dial = new AbortController()
        const signal = AbortSignal.any([this.controller.signal, dial.signal])
        const timer = setTimeout(() => dial.abort(new AudioError('cloudFailed')), 15_000)
        try {
            // A work-only call never requests a grant or opens a Google connection.
            if (!this.cloud) {
                const { connectGemini } = await import('./gemini')
                signal.throwIfAborted()
                const connection = await connectGemini(this.channel, this.events, signal, this.options)
                signal.throwIfAborted()
                this.cloud = connection
            }
            this.cloud.submitTrial(words, frames)
        } catch (error) {
            if (!signal.aborted || signal.reason instanceof AudioError) {
                this.events.fault(error instanceof AudioError ? error.issue : 'cloudFailed', true)
            }
        } finally {
            clearTimeout(timer)
            if (this.dial === dial) this.dial = undefined
        }
    }

    async open() {
        const { signal } = this.controller
        this.watch = setTimeout(() => this.events.fault('disconnected', true), 20_000)
        const channel = this.channel = await openChannel(signal)
        signal.throwIfAborted()
        const level = (value: number) => this.events.level(value)
        const trial = this.options.engine === 'trial'
        if (!(await this.api.getDictationStatus()).available) throw new AudioError('unsupported')
        signal.throwIfAborted()
        if (this.options.engine === 'gemini') {
            const { connectGemini } = await import('./gemini')
            signal.throwIfAborted()
            this.cloud = await connectGemini(channel, this.events, signal, this.options)
        }
        signal.throwIfAborted()
        const gate = this.gate = new SentenceGate({
            began: frames => {
                this.kicked()
                this.events.began()
                if (trial) this.mute()
                else this.cloud?.start(frames)
            },
            audio: trial ? undefined : frame => this.cloud?.input(frame),
            caption: this.events.caption,
            trial: trial ? {
                eligible: words => !this.localOnly && !keepOnDevice(words),
                submit: (words, frames) => void this.trialReply(words, frames)
            } : undefined,
            transcribe: async (blob, cancel) => {
                const timed = AbortSignal.any([signal, cancel, AbortSignal.timeout(18000)])
                const result = await this.api.transcribeAudio(blob, { hotwords: HOTWORDS, signal: timed })
                return normalizeSpeech(result.text)
            },
            commit: question => {
                this.kicked()
                if (trial) this.useWorkspace()
                if (this.cloud) this.cloud.commit(question)
                else void this.events.question(question)
            },
            failed: long => {
                if (!trial) this.cloud?.discard()
                this.events.fault(long ? 'tooLong' : 'silent', false)
            }
        })
        clearTimeout(this.watch)
        this.kicked()
        let lastLevel = 0
        let lastFrame = performance.now()
        const check = () => {
            if (signal.aborted) return
            if (performance.now() - lastFrame > 3500) this.events.fault('disconnected', true)
            else this.watch = setTimeout(check, 1500)
        }
        this.watch = setTimeout(check, 1500)
        channel.listen(frame => {
            if (signal.aborted) return
            const now = lastFrame = performance.now()
            // Do not rerender the avatar for every 20 ms packet.
            if (now - lastLevel > 75) {
                lastLevel = now
                const value = Math.min(1, volume(frame) * 10)
                level(value)
            }
            gate.push(frame, this.events.speaking() || channel.remaining() > 0)
        })
        this.events.listening()
    }

    async speak(text: string, signal: AbortSignal, start: () => void) {
        const audio = await this.options.speech(text, AbortSignal.any([signal, AbortSignal.timeout(8500)]))
        signal.throwIfAborted()
        if (!this.channel) throw new AudioError('noVoice')
        this.kicked()
        await this.channel.play(audio, signal, start)
    }

    mute() {
        this.dial?.abort()
        this.cloud?.mute()
        this.channel?.silence()
    }

    close() {
        clearTimeout(this.idle)
        clearTimeout(this.watch)
        this.gate?.close()
        this.controller.abort()
        this.cloud?.close()
        this.channel?.close()
    }
}
