import { AudioError, type AudioProblem } from './audio'
import { openChannel, SentenceGate, volume, type CallChannel } from './duplex'
import type { BrainClient, BrainProgress, CerebellumConnection, Mark } from './cerebellum'

/** The only call room: Gemini Live is the cerebellum, the HAQI 小哈 session is the brain. */
export type CallOptions = { engine: 'brain'; brain: BrainClient }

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
    /** Questions still waiting for HAQI and how many steps the brain has taken. */
    brain?: (progress: BrainProgress[]) => void
    /** Per-turn latency marks (performance.now). */
    mark?: (mark: Mark, at: number) => void
}

export class VoiceCall {
    readonly controller = new AbortController()
    private channel?: CallChannel
    private gate?: SentenceGate
    private idle?: ReturnType<typeof setTimeout>
    private cloud?: CerebellumConnection
    private watch?: ReturnType<typeof setTimeout>
    private thinking = 0

    constructor(readonly options: CallOptions, private events: CallEvents) {}

    private kicked = () => {
        clearTimeout(this.idle)
        // 大脑还在想的时候不算冷场，不挂断。
        this.idle = setTimeout(() => this.thinking ? this.kicked() : this.events.fault('silent', true), 90_000)
    }

    async open() {
        const { signal } = this.controller
        this.watch = setTimeout(() => this.events.fault('disconnected', true), 20_000)
        const channel = this.channel = await openChannel(signal)
        signal.throwIfAborted()
        const { connectCerebellum } = await import('./cerebellum')
        signal.throwIfAborted()
        this.cloud = await connectCerebellum(channel, {
            ...this.events,
            brain: progress => {
                this.thinking = progress.length
                this.events.brain?.(progress)
            }
        }, signal, this.options.brain)
        signal.throwIfAborted()
        // Gemini hears the raw audio; the gate only decides where a turn starts and ends.
        const gate = this.gate = new SentenceGate({
            began: frames => {
                this.kicked()
                this.events.began()
                this.cloud?.start(frames)
            },
            audio: frame => this.cloud?.input(frame),
            commit: () => {
                this.kicked()
                this.cloud?.commit()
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
                this.events.level(Math.min(1, volume(frame) * 10))
            }
            gate.push(frame, this.events.speaking() || channel.remaining() > 0)
        })
        this.events.listening()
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

export { AudioError }
