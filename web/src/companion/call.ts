import { AudioError, HOTWORDS, type AudioProblem } from './audio'
import { openChannel, SentenceGate, volume, type CallChannel } from './duplex'
import { keepOnDevice, normalizeSpeech } from './dialogue'
import type { VoicePort } from './session'
import type { GeminiAccess, GeminiConnection } from './gemini'
import type { BrainClient, BrainProgress, Mark } from './cerebellum'

export type CallOptions = ({ engine: 'local' } | GeminiAccess | { engine: 'brain'; brain: BrainClient }) & {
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
    /** 只有大脑房间会报：还在等 HAQI 的问题和它走了几步。 */
    brain?: (progress: BrainProgress[]) => void
    /** 只有大脑房间会报：每轮的延迟打点，单位毫秒（performance.now）。 */
    mark?: (mark: Mark, at: number) => void
}

export class VoiceCall {
    readonly controller = new AbortController()
    private channel?: CallChannel
    private gate?: SentenceGate
    private idle?: ReturnType<typeof setTimeout>
    private cloud?: GeminiConnection
    private trial?: { dial: AbortController; ready: Promise<void>; used: boolean }
    private turn = 0
    private localOnly = false
    private watch?: ReturnType<typeof setTimeout>

    constructor(private api: Pick<VoicePort, 'getDictationStatus' | 'transcribeAudio'>,
        readonly options: CallOptions, private events: CallEvents) {}

    private thinking = 0
    private kicked = () => {
        clearTimeout(this.idle)
        // 大脑还在想的时候不算冷场，不挂断。
        this.idle = setTimeout(() => this.thinking ? this.kicked() : this.events.fault('silent', true), 90_000)
    }

    /** One-way for a call, including follow-ups without a workspace keyword.
     * A transition never depends on a cloud tool call or a cloud transcript. */
    useWorkspace() {
        if (this.options.engine !== 'trial' || this.localOnly) return
        this.localOnly = true
        this.trial?.dial.abort()
        this.trial = undefined
        this.cloud?.close()
        this.cloud = undefined
        this.channel?.silence()
        this.options.onWorkspace?.()
    }

    // This handshake has no reference to microphone frames or transcripts. Its
    // lifetime belongs to the call, not to the first sentence that waits for it.
    private prepareTrial(channel: CallChannel, access: Extract<GeminiAccess, { engine: 'trial' }>) {
        if (this.trial) return this.trial
        const dial = new AbortController()
        const signal = AbortSignal.any([this.controller.signal, dial.signal])
        const timer = setTimeout(() => dial.abort(new AudioError('cloudFailed')), 15_000)
        const ready = import('./gemini').then(async ({ connectGemini }) => {
            signal.throwIfAborted()
            const connection = await connectGemini(channel, {
                ...this.events,
                fault: (issue, fatal) => {
                    if (signal.aborted) return
                    if (trial.used) this.events.fault(issue, fatal)
                    else dial.abort(new AudioError(issue))
                }
            }, signal, access)
            signal.throwIfAborted()
            this.cloud = connection
        }).catch(error => {
            // A failed warm-up must not end a local conversation. Surface the
            // failure only if a cleared turn needs it; never retry the audio.
            dial.abort(error instanceof AudioError ? error : new AudioError('cloudFailed'))
        }).finally(() => clearTimeout(timer))
        const trial = { dial, ready, used: false }
        this.trial = trial
        return trial
    }

    private async trialReply(words: string, frames: readonly Int16Array[]) {
        if (!this.channel || this.localOnly || this.options.engine !== 'trial') return
        this.kicked()
        this.events.heard(words)
        const turn = this.turn
        const trial = this.prepareTrial(this.channel, this.options)
        await trial.ready
        if (turn !== this.turn || this.controller.signal.aborted || this.localOnly) return
        try {
            trial.dial.signal.throwIfAborted()
            if (!this.cloud) throw new AudioError('cloudFailed')
            trial.used = true
            this.cloud.submitTrial(words, frames)
        } catch (error) {
            this.events.fault(error instanceof AudioError ? error.issue : 'cloudFailed', true)
        }
    }

    async open() {
        const { signal } = this.controller
        this.watch = setTimeout(() => this.events.fault('disconnected', true), 20_000)
        const channel = this.channel = await openChannel(signal)
        signal.throwIfAborted()
        const level = (value: number) => this.events.level(value)
        const trial = this.options.engine === 'trial'
        const realtime = this.options.engine === 'realtime' || this.options.engine === 'brain'
        if (!realtime && !(await this.api.getDictationStatus()).available) throw new AudioError('unsupported')
        signal.throwIfAborted()
        if (this.options.engine === 'brain') {
            const { connectCerebellum } = await import('./cerebellum')
            signal.throwIfAborted()
            this.cloud = await connectCerebellum(channel, {
                ...this.events,
                brain: progress => {
                    this.thinking = progress.length
                    this.events.brain?.(progress)
                }
            }, signal, this.options.brain)
        } else if (this.options.engine === 'gemini' || this.options.engine === 'realtime') {
            const { connectGemini } = await import('./gemini')
            signal.throwIfAborted()
            this.cloud = await connectGemini(channel, this.events, signal, this.options)
        } else if (this.options.engine === 'trial' && this.options.input === 'text' && !this.localOnly) {
            this.prepareTrial(channel, this.options)
        }
        signal.throwIfAborted()
        const gate = this.gate = new SentenceGate(realtime ? {
            streamOnly: true,
            began: frames => {
                this.kicked()
                this.events.began()
                this.cloud?.start(frames)
            },
            audio: frame => this.cloud?.input(frame),
            commit: () => {
                this.kicked()
                this.cloud?.commit('')
            },
            failed: long => {
                this.cloud?.discard()
                this.events.fault(long ? 'tooLong' : 'silent', false)
            }
        } : {
            began: frames => {
                this.kicked()
                this.events.began()
                if (trial) this.mute()
                else this.cloud?.start(frames)
            },
            audio: trial ? undefined : frame => this.cloud?.input(frame),
            caption: this.events.caption,
            trial: trial ? {
                textOnly: this.options.engine === 'trial' && this.options.input === 'text',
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
        this.turn++
        if (!this.cloud && this.options.engine === 'trial' && this.options.input !== 'text') {
            this.trial?.dial.abort()
            this.trial = undefined
        }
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
