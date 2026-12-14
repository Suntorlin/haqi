/** Local voice I/O only. One bounded recording per turn; no third-party voice SDK. */
export const HOTWORDS = ['会话', '小哈', 'HAQI', '验收', '待确认', '进度', '会话列表']
export type AudioProblem = 'denied' | 'unsupported' | 'silent' | 'failed' | 'noVoice'
export class AudioError extends Error {
    constructor(readonly issue: AudioProblem) { super(issue) }
}

export function chineseVoice(voices: SpeechSynthesisVoice[]) {
    const local = voices.filter(v => v.localService && /^zh(?:[-_]|$)/i.test(v.lang))
    return local.find(v => /^(婷婷|Tingting|Ting-Ting)$/i.test(v.name))
        ?? local.find(v => /^zh[-_](CN|Hans)/i.test(v.lang)) ?? local[0]
}

export function speak(text: string, signal: AbortSignal, onStart: () => void): Promise<void> {
    const synth = window.speechSynthesis
    const voice = synth && chineseVoice(synth.getVoices())
    if (!voice || !window.SpeechSynthesisUtterance) return Promise.reject(new AudioError('noVoice'))
    return new Promise((resolve, reject) => {
        signal.throwIfAborted()
        const line = new SpeechSynthesisUtterance(text)
        line.lang = voice.lang
        line.voice = voice
        let timeout = window.setTimeout(fail, 4000)
        function clean() {
            clearTimeout(timeout)
            signal.removeEventListener('abort', stop)
            line.onstart = line.onend = line.onerror = null
        }
        function stop() {
            clean()
            synth.cancel()
            resolve()
        }
        function fail() {
            clean()
            synth.cancel()
            reject(new AudioError('noVoice'))
        }
        line.onstart = () => {
            clearTimeout(timeout)
            timeout = window.setTimeout(fail, 45000)
            onStart()
        }
        line.onend = () => { clean(); resolve() }
        line.onerror = fail
        signal.addEventListener('abort', stop, { once: true })
        try { synth.speak(line) } catch { fail() }
    })
}

/** About a second of quiet after speech, 9 seconds to start, 30 seconds hard cap. */
export class EndOfTurn {
    private voiced = 0
    private lastVoice = 0
    sample(elapsed: number, level: number): 'listen' | 'finish' | 'silent' {
        if (level > 0.012) {
            this.voiced++
            this.lastVoice = elapsed
        }
        if (this.voiced < 3) return elapsed >= 9000 ? 'silent' : 'listen'
        return elapsed >= 30000 || elapsed - this.lastVoice >= 1100 ? 'finish' : 'listen'
    }
}

export async function capture(
    signal: AbortSignal,
    onReady: (finish: () => void) => void,
    onLevel: (level: number) => void
): Promise<Blob> {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new AudioError('unsupported')
    signal.throwIfAborted()
    let stream: MediaStream
    try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    } catch (error) {
        throw new AudioError(error instanceof DOMException && /NotAllowed|Security/.test(error.name) ? 'denied' : 'unsupported')
    }
    let context: AudioContext | undefined
    let timer: number | undefined
    try {
        signal.throwIfAborted()
        const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus']
            .find(type => MediaRecorder.isTypeSupported?.(type))
        const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
        let analyser: AnalyserNode | undefined
        try {
            context = new AudioContext()
            analyser = context.createAnalyser()
            analyser.fftSize = 1024
            context.createMediaStreamSource(stream).connect(analyser)
            void context.resume().catch(() => {})
        } catch { analyser = undefined } // Still allow manual finish.
        const samples = new Float32Array(1024)
        const detector = new EndOfTurn()
        const parts: Blob[] = []
        return await new Promise<Blob>((resolve, reject) => {
            const finish = () => {
                if (recorder.state !== 'inactive') recorder.stop()
            }
            const cancel = () => {
                finish()
                reject(signal.reason)
            }
            recorder.ondataavailable = e => { if (!signal.aborted && e.data.size) parts.push(e.data) }
            recorder.onerror = () => reject(new AudioError('failed'))
            recorder.onstop = () => {
                signal.removeEventListener('abort', cancel)
                if (!parts.length || signal.aborted) reject(new AudioError('silent'))
                else resolve(new Blob(parts, { type: recorder.mimeType || mimeType || parts[0].type }))
            }
            recorder.start()
            signal.addEventListener('abort', cancel, { once: true })
            const started = performance.now()
            timer = window.setInterval(() => {
                const elapsed = performance.now() - started
                if (elapsed >= 30000) { finish(); return }
                if (!analyser || context?.state !== 'running') return
                analyser.getFloatTimeDomainData(samples)
                let energy = 0
                for (const s of samples) energy += s * s
                const rms = Math.sqrt(energy / samples.length)
                onLevel(Math.min(1, rms * 10))
                const next = detector.sample(elapsed, rms)
                if (next === 'silent') reject(new AudioError('silent'))
                if (next !== 'listen') finish()
            }, 60)
            onReady(finish)
        })
    } finally {
        clearInterval(timer)
        stream.getTracks().forEach(track => track.stop())
        if (context) void context.close().catch(() => {})
    }
}
