import worklet from './frames.worklet.js?url'
import { AudioError } from './audio'

/** One call owns one input track and output clock. All buffers die with the call. */
export type CallChannel = {
    listen: (frame: (samples: Int16Array) => void) => void
    enqueue: (pcm: Int16Array, rate: number) => void
    play: (audio: ArrayBuffer, signal: AbortSignal, start: () => void) => Promise<void>
    silence: () => void
    remaining: () => number
    close: () => void
}

// Convert one 20 ms frame. Averaging over sample windows also attenuates frequencies
// above the target band. The input devices normally run at 44.1 kHz or 48 kHz.
export function downsample(samples: Float32Array, rate: number) {
    const ratio = rate / 16000
    const out = new Int16Array(Math.round(samples.length / ratio))
    for (let i = 0; i < out.length; i++) {
        const from = Math.floor(i * ratio)
        const to = Math.min(samples.length, Math.max(from + 1, Math.floor((i + 1) * ratio)))
        let total = 0
        for (let j = from; j < to; j++) total += samples[j]
        out[i] = Math.round(Math.max(-1, Math.min(1, total / (to - from))) * 32767)
    }
    return out
}

export async function openChannel(signal: AbortSignal): Promise<CallChannel> {
    if (!window.AudioContext || !navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
        throw new AudioError('unsupported')
    }
    signal.throwIfAborted()
    // Resume synchronously on the user's tap, before waiting on any network operation.
    const context = new AudioContext({ latencyHint: 'interactive' })
    const resumed = context.resume().catch(() => undefined)
    let stream: MediaStream | undefined
    let sink: AudioWorkletNode | undefined
    let closed = false
    let tail = 0
    const playing = new Set<AudioBufferSourceNode>()
    function silence() {
        for (const source of playing) {
            try { source.stop() } catch { /* Already ended. */ }
            source.disconnect()
        }
        playing.clear()
        tail = 0
    }
    function close() {
        stream?.getTracks().forEach(track => track.stop())
        if (closed) return
        closed = true
        signal.removeEventListener('abort', close)
        silence()
        if (sink) {
            sink.port.onmessage = null
            sink.port.close()
            sink.disconnect()
        }
        void context.close().catch(() => {})
    }
    signal.addEventListener('abort', close, { once: true })
    function schedule(buffer: AudioBuffer, done?: () => void) {
        if (closed) return
        const node = context.createBufferSource()
        node.buffer = buffer
        node.connect(context.destination)
        node.onended = () => {
            playing.delete(node)
            node.disconnect()
            done?.()
        }
        playing.add(node)
        const start = Math.max(tail, context.currentTime + .008)
        node.start(start)
        tail = start + buffer.duration
    }
    try {
        stream = await navigator.mediaDevices.getUserMedia({
            audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        })
        signal.throwIfAborted()
        await Promise.all([resumed, context.audioWorklet.addModule(worklet)])
        signal.throwIfAborted()
        if (context.state !== 'running') throw new AudioError('unsupported')
        sink = new AudioWorkletNode(context, 'voice-frames', { numberOfInputs: 1, numberOfOutputs: 1 })
        const input = context.createMediaStreamSource(stream)
        input.connect(sink)
        // The processor writes silence. Keeping a graph to the destination prevents
        // suspended background processing on browsers that prune unused nodes.
        sink.connect(context.destination)
        return {
            listen(frame) {
                if (!sink || closed) return
                sink.port.onmessage = event => {
                    if (!closed && event.data instanceof Float32Array) frame(downsample(event.data, context.sampleRate))
                }
            },
            enqueue(pcm, rate) {
                if (closed || !pcm.length) return
                const buffer = context.createBuffer(1, pcm.length, rate)
                const samples = buffer.getChannelData(0)
                for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i] / 32768
                schedule(buffer)
            },
            async play(audio, cancel, start) {
                const buffer = await context.decodeAudioData(audio)
                cancel.throwIfAborted()
                signal.throwIfAborted()
                await new Promise<void>((resolve, reject) => {
                    const finish = () => { cancel.removeEventListener('abort', abort); resolve() }
                    const abort = () => { silence(); finish() }
                    if (closed) { reject(new AudioError('failed')); return }
                    cancel.addEventListener('abort', abort, { once: true })
                    schedule(buffer, finish)
                    start()
                })
            },
            remaining: () => Math.max(0, tail - context.currentTime),
            silence, close
        }
    } catch (error) {
        close()
        if (error instanceof DOMException && /NotAllowed|Security/.test(error.name)) throw new AudioError('denied')
        throw error instanceof AudioError ? error : new AudioError('unsupported')
    }
}

export function wav(frames: Int16Array[]) {
    const count = frames.reduce((n, f) => n + f.length, 0)
    const buffer = new ArrayBuffer(44 + count * 2)
    const view = new DataView(buffer)
    const tag = (i: number, s: string) => { for (const ch of s) view.setUint8(i++, ch.charCodeAt(0)) }
    tag(0, 'RIFF')
    view.setUint32(4, buffer.byteLength - 8, true)
    tag(8, 'WAVEfmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, 16000, true)
    view.setUint32(28, 32000, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    tag(36, 'data')
    view.setUint32(40, 2 * count, true)
    const out = new Int16Array(buffer, 44)
    let offset = 0
    for (const f of frames) { out.set(f, offset); offset += f.length }
    return new Blob([buffer], { type: 'audio/wav' })
}

export function volume(samples: Int16Array) {
    let squares = 0
    for (const sample of samples) squares += sample * sample
    return Math.sqrt(squares / Math.max(1, samples.length)) / 32768
}

type ListenActions = {
    began: (onset: readonly Int16Array[]) => void
    audio?: (frame: Int16Array) => void
    transcribe: (data: Blob, signal: AbortSignal) => Promise<string>
    trial?: {
        eligible: (words: string) => boolean
        submit: (words: string, frames: readonly Int16Array[]) => void
    }
    commit: (words: string) => void
    failed: (long: boolean) => void
}

/** Start ASR on a pause, but never hand a partial sentence to a tool. Continuing
 * speech cancels the guess and retains BOTH parts of the original utterance. */
export class SentenceGate {
    private roll: Int16Array[] = []
    private sentence?: Int16Array[]
    private streak = 0
    private quiet = 0
    private draft?: AbortController
    private ready?: string
    private error = false
    private closed = false
    private ambient = .003

    constructor(private readonly actions: ListenActions) {}

    private invalidate() {
        this.draft?.abort()
        this.draft = undefined
        this.ready = undefined
        this.error = false
    }

    private reset() {
        this.invalidate()
        this.sentence = undefined
        this.streak = this.quiet = 0
        this.roll = []
    }

    close() { this.closed = true; this.reset() }

    push(frame: Int16Array, playing: boolean) {
        if (this.closed) return
        const level = volume(frame)
        const voiced = level > Math.max(playing ? .026 : .011, this.ambient * (playing ? 4.5 : 3.0))
        if (!this.sentence) {
            if (!voiced) this.ambient = Math.min(.022, .975 * this.ambient + .025 * level)
            this.roll.push(frame)
            if (this.roll.length > 22) this.roll.shift()
            this.streak = voiced ? this.streak + 1 : 0
            if (this.streak < (playing ? 8 : 4)) return
            this.sentence = this.roll
            this.roll = []
            this.streak = this.quiet = 0
            this.actions.began(this.sentence)
            return
        }
        this.sentence.push(frame)
        this.actions.audio?.(frame)
        if (this.sentence.length >= 1500) {
            this.reset()
            this.actions.failed(true)
            return
        }
        if (voiced) {
            if (this.draft) this.invalidate()
            this.quiet = 0
            return
        }
        this.quiet++
        if (this.quiet === 25) {
            const controller = new AbortController()
            this.draft = controller
            const blob = wav(this.sentence)
            void this.actions.transcribe(blob, controller.signal).then(text => {
                if (controller.signal.aborted) return
                this.ready = text
                this.check()
            }).catch(() => {
                if (controller.signal.aborted) return
                this.error = true
                this.check()
            })
        }
        this.check()
    }

    private check() {
        if (this.quiet < 35 || (this.ready === undefined && !this.error)) return
        const words = this.ready?.trim()
        const trial = this.actions.trial
        const frames = this.sentence
        // Only an eligible, locally recognized utterance can leave the device.
        // Give work requests the full two-second window to correct or retract.
        if (trial && frames && words && trial.eligible(words)) {
            this.reset()
            trial.submit(words, frames)
            return
        }
        if (this.quiet < 100) return
        this.reset()
        if (!words) this.actions.failed(false)
        else this.actions.commit(words)
    }
}
