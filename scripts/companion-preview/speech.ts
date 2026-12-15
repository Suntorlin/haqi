import { isAbsolute } from 'node:path'
import { macSpeech, speechText } from '../../hub/src/companion/preview'

function start(path: string) {
    const proc = Bun.spawn([path], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' })
    const reader = proc.stdout.getReader()
    const stop = () => proc.kill()
    return {
        stop,
        async render(text: string, signal: AbortSignal) {
            signal.throwIfAborted()
            signal.addEventListener('abort', stop, { once: true })
            try {
                proc.stdin.write(speechText(text) + '\n')
                await proc.stdin.flush()
                let line = ''
                while (!line.endsWith('\n')) {
                    const { done, value } = await reader.read()
                    if (done) throw Error('Speech helper exited')
                    line += Buffer.from(value).toString('ascii')
                    if (line.length > 11_000_000) throw Error('Speech too long')
                }
                signal.throwIfAborted()
                const audio = Buffer.from(line, 'base64')
                if (audio.length <= 44 || audio.toString('ascii', 0, 4) !== 'RIFF' ||
                    audio.readUInt32LE(4) !== audio.length - 8 || audio.toString('ascii', 8, 12) !== 'WAVE') {
                    throw Error('Invalid speech response')
                }
                return audio
            } finally {
                signal.removeEventListener('abort', stop)
            }
        }
    }
}

// The preview admits at most two speech requests. Serialize pipe access and
// retire the entire pipe on cancellation: old audio cannot reach a new caller.
export function macSpeaker(path?: string) {
    if (!path) return macSpeech
    if (!isAbsolute(path)) throw Error('Use an absolute speech helper path')
    let worker: ReturnType<typeof start> | undefined
    async function render(text: string, signal: AbortSignal) {
        signal.throwIfAborted()
        try {
            worker ??= start(path!)
            return await worker.render(text, AbortSignal.any([signal, AbortSignal.timeout(2500)]))
        } catch (error) {
            worker?.stop()
            worker = undefined
            throw error
        }
    }
    // A fixed warm-up is rendered in memory only; no microphone or speaker.
    let tail = render('好。', AbortSignal.timeout(3000)).then(() => {}, () => {})
    return (text: string, signal: AbortSignal) => {
        const job = tail.then(() => render(text, signal))
        tail = job.then(() => {}, () => {})
        return job.catch(() => {
            signal.throwIfAborted()
            return macSpeech(text, signal)
        })
    }
}
