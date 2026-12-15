import { isAbsolute, join } from 'node:path'

// Only accept the bounded, mono PCM16 WAV emitted by the duplex microphone.
// Arbitrary media, partial headers and uploads with extra chunks use the Hub.
export function microphonePcm(wav: ArrayBuffer) {
    const data = Buffer.from(wav)
    if (data.length < 44 + 640 || data.length > 44 + 30 * 32000 || data.length % 2 ||
        data.toString('latin1', 0, 4) !== 'RIFF' || data.readUInt32LE(4) !== data.length - 8 ||
        data.toString('latin1', 8, 16) !== 'WAVEfmt ' || data.readUInt32LE(16) !== 16 ||
        data.readUInt16LE(20) !== 1 || data.readUInt16LE(22) !== 1 || data.readUInt32LE(24) !== 16000 ||
        data.readUInt32LE(28) !== 32000 || data.readUInt16LE(32) !== 2 || data.readUInt16LE(34) !== 16 ||
        data.toString('latin1', 36, 40) !== 'data' || data.readUInt32LE(40) !== data.length - 44) return
    return data.subarray(44)
}

function start(python: string, model: string) {
    const proc = Bun.spawn([python, '-I', '-u', join(import.meta.dir, 'dictation.py'), model], {
        stdin: 'pipe', stdout: 'pipe', stderr: 'ignore',
        env: { HOME: process.env.HOME, PATH: process.env.PATH, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' }
    })
    const reader = proc.stdout.getReader()
    let ready = false
    let busy = false
    const stop = () => proc.kill()
    let timer = setTimeout(stop, 20_000)
    const arm = (ms: number) => {
        clearTimeout(timer)
        timer = setTimeout(stop, ms)
    }
    async function line() {
        let text = ''
        while (!text.endsWith('\n')) {
            const chunk = await reader.read()
            if (chunk.done) throw Error('Recognizer stopped')
            text += Buffer.from(chunk.value).toString('ascii')
            if (text.length > 32_768) throw Error('Unexpected recognizer output')
        }
        return text.trim()
    }
    void line().then(result => {
        if (result !== 'ready') throw Error('Recognizer not ready')
        ready = true
        arm(180_000)
    }).catch(stop)
    void proc.exited.then(() => clearTimeout(timer))
    return {
        exited: proc.exited,
        touch() { if (ready && !busy) arm(180_000) },
        async hear(pcm: Buffer, hotwords: string[], signal: AbortSignal) {
            if (!ready || busy || signal.aborted) return
            // One request owns the pipe until its reply has been drained,
            // even if a new phrase has already cancelled its browser request.
            busy = true
            arm(3500)
            try {
                proc.stdin.write(JSON.stringify([pcm.toString('base64'), hotwords]) + '\n')
                await proc.stdin.flush()
                const text: unknown = JSON.parse(await line())
                if (typeof text !== 'string' || text.length > 4000) throw Error('Invalid transcription')
                if (!signal.aborted && text.trim()) return text.trim()
            } catch {
                ready = false
                stop()
            } finally {
                busy = false
                if (ready) arm(180_000)
            }
            return undefined
        }
    }
}

/** Optional private-preview accelerator. A cold or failed worker never blocks
 * the existing local recognizer. No Hub credentials or audio files on disk. */
export function localDictation(python?: string, model?: string) {
    if (!python && !model) return
    if (!python || !model || !isAbsolute(python) || !isAbsolute(model)) {
        throw Error('Set both absolute paths for the dictation helper')
    }
    let worker: ReturnType<typeof start> | undefined
    let retry = 0
    const warm = () => {
        if (worker) return worker.touch()
        if (Date.now() < retry) return
        retry = Date.now() + 30_000
        try {
            worker = start(python, model)
            void worker.exited.then(() => { worker = undefined })
        } catch { /* Hub fallback */ }
    }
    return {
        warm,
        async hear(wav: ArrayBuffer, hotwords: string[], signal: AbortSignal) {
            const pcm = microphonePcm(wav)
            if (!pcm || signal.aborted) return
            warm()
            return worker?.hear(pcm, hotwords.slice(0, 80), signal)
        }
    }
}
