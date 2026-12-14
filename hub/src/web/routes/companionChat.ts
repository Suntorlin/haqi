import { createConnection } from 'node:net'
import { z } from 'zod'

const question = z.string().trim().min(1).max(500)
const reply = z.string().trim().min(1).max(600)
const input = z.object({
    question,
    audio: z.enum(['voice', 'text', 'muted']).optional(),
    history: z.array(z.object({ question, reply }).strict()).max(4)
}).strict()
const output = z.object({ text: reply }).strict()
let active = 0

/** One bounded line per connection. Never pass HTTP headers, credentials or tools to the model. */
function askLocal(path: string, body: string, signal: AbortSignal): Promise<string> {
    return new Promise((resolve, reject) => {
        signal.throwIfAborted()
        const socket = createConnection({ path })
        let data = ''
        let done = false
        const stop = () => finish()
        const timer = setTimeout(stop, 20_000)
        function finish(text?: string) {
            if (done) return
            done = true
            clearTimeout(timer)
            signal.removeEventListener('abort', stop)
            socket.destroy()
            if (text) resolve(text)
            else reject(new Error('Local conversation unavailable'))
        }
        signal.addEventListener('abort', stop, { once: true })
        socket.setEncoding('utf8')
        socket.on('error', stop)
        socket.on('close', stop)
        socket.once('connect', () => socket.write(body + '\n'))
        socket.on('data', chunk => {
            data += chunk
            if (data.length > 8192) return stop()
            if (!data.includes('\n')) return
            try {
                const result = output.parse(JSON.parse(data))
                if (/<\/?think\b/i.test(result.text)) return stop()
                finish(result.text)
            } catch { stop() }
        })
    })
}

/** Called after HAQI account authentication. One active turn plus one waiting turn on a single local model. */
export async function companionResponse(request: Request, path = process.env.HAQI_COMPANION_SOCKET): Promise<Response> {
    const error = (status: number) => Response.json({ error: 'Companion unavailable' }, { status })
    if (!path) return error(503)
    if (Number(request.headers.get('content-length')) > 24_576) return error(413)
    const parsed = input.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return error(400)
    if (active >= 2) return error(429)
    active++
    try {
        const text = await askLocal(path, JSON.stringify(parsed.data), request.signal)
        return Response.json({ text }, { headers: { 'Cache-Control': 'no-store' } })
    } catch {
        return error(503)
    } finally {
        active--
    }
}
