import { AudioError, HOTWORDS, type AudioProblem } from './audio'
import { openChannel, SentenceGate, volume, type CallChannel } from './duplex'
import { normalizeSpeech } from './dialogue'
import type { VoicePort } from './session'
import type { GeminiConnection } from './gemini'

export type CallOptions = {
    engine: 'local' | 'gemini'
    // A user-supplied key is transient. It must not enter HAQI, local storage, logs or URLs.
    key?: string
    speech: (text: string, signal: AbortSignal) => Promise<ArrayBuffer>
}

export type CallEvents = {
    listening: () => void
    level: (value: number) => void
    began: () => void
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
    private watch?: ReturnType<typeof setTimeout>

    constructor(private api: VoicePort, readonly options: CallOptions, private events: CallEvents) {}

    private kicked = () => {
        clearTimeout(this.idle)
        this.idle = setTimeout(() => this.events.fault('silent', true), 90_000)
    }

    async open() {
        const { signal } = this.controller
        this.watch = setTimeout(() => this.events.fault('disconnected', true), 20_000)
        const channel = this.channel = await openChannel(signal)
        signal.throwIfAborted()
        const level = (value: number) => this.events.level(value)
        if (!(await this.api.getDictationStatus()).available) throw new AudioError('unsupported')
        signal.throwIfAborted()
        if (this.options.engine === 'gemini') {
            const { connectGemini } = await import('./gemini')
            signal.throwIfAborted()
            this.cloud = await connectGemini(channel, this.events, signal, this.options.key)
        }
        signal.throwIfAborted()
        const gate = this.gate = new SentenceGate({
            began: frames => {
                this.kicked()
                this.events.began()
                this.cloud?.start(frames)
            },
            audio: frame => this.cloud?.input(frame),
            transcribe: async (blob, cancel) => {
                const timed = AbortSignal.any([signal, cancel, AbortSignal.timeout(18000)])
                const result = await this.api.transcribeAudio(blob, { hotwords: HOTWORDS, signal: timed })
                return normalizeSpeech(result.text)
            },
            commit: question => {
                this.kicked()
                if (this.cloud) this.cloud.commit(question)
                else void this.events.question(question)
            },
            failed: long => {
                this.cloud?.discard()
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
