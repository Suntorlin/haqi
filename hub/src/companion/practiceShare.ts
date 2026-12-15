import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createPreview, type previewHub } from './preview'

type PracticeShare = {
    origin: string
    site: string
    practice: ReturnType<typeof previewHub>
    invite: string
    expires: number
    speak?: (text: string, signal: AbortSignal) => Promise<Uint8Array>
}

const headers = {
    'X-Voice-Practice': 'guest',
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff'
}
const deny = (status: number) => new Response(null, { status, headers })
const digest = (v: string) => createHash('sha256').update(v).digest()
const cookie = '__Host-voice-practice'
const lifetime = 24 * 3600_000

/** Short-lived guest site. This process receives only an isolated training Hub.
 * There is no default workspace, real Hub credential, admin key or external
 * sign-in on this host. The training ASR checks with the training Hub too. */
export function createPracticeShare(config: PracticeShare, now: () => number = Date.now) {
    if (!/^https:\/\/[a-z0-9.-]+$/.test(config.origin) || !/^[a-zA-Z0-9_-]{43}$/.test(config.invite) ||
        !Number.isSafeInteger(config.expires) || config.expires <= now() || config.expires > now() + lifetime) {
        throw Error('Invalid practice invitation')
    }
    const host = new URL(config.origin).host
    const proof = digest(config.invite)
    const sessions = new Set<string>()
    function authorized(req: Request) {
        const value = req.headers.get('cookie')?.split(';').map(s => s.trim())
            .find(s => s.startsWith(cookie + '='))?.slice(cookie.length + 1)
        return !!value && sessions.has(digest(value).toString('hex'))
    }
    const lab = createPreview({
        site: config.site,
        origin: config.origin,
        login: async req => authorized(req) ? 'practice' : undefined,
        socket: '',
        personal: async (path, options) => {
            if (path !== '/api/voice/dictation' && !path.startsWith('/api/voice/transcribe?')) return deny(403)
            return config.practice(path, options)
        },
        practice: config.practice,
        speak: config.speak
    })
    const requests: number[] = []
    return async function practice(request: Request): Promise<Response> {
        const time = now()
        const url = new URL(request.url)
        if ((request.headers.get('host') ?? url.host) !== host) return deny(403)
        const { pathname: path } = url
        if (path === '/') return new Response(null, { status: 302, headers: { ...headers, Location: '/share/voice/lab' } })
        if (path === '/share/voice/lab' || path.startsWith('/assets/') || path === '/icon.svg') return lab(request)
        if (time >= config.expires) { sessions.clear(); return deny(410) }
        if (!path.startsWith('/api/')) return deny(404)
        if (request.method === 'POST' && request.headers.get('origin') !== config.origin) return deny(403)
        if (request.headers.has('origin') && request.headers.get('origin') !== config.origin) return deny(403)
        if (request.headers.get('sec-fetch-site') === 'cross-site') return deny(403)
        if (path === '/api/voice/invite') {
            if (request.method !== 'POST') return deny(405)
            const code = request.headers.get('x-voice-invite') ?? ''
            if (!timingSafeEqual(proof, digest(code))) return deny(401)
            if (authorized(request)) return new Response(null, { status: 204, headers })
            // Allow reopening on a phone and a desktop, not unlimited devices.
            if (sessions.size >= 8) return deny(429)
            const value = randomBytes(32).toString('base64url')
            sessions.add(digest(value).toString('hex'))
            const seconds = Math.ceil((config.expires - time) / 1000)
            return new Response(null, { status: 204, headers: { ...headers,
                'Set-Cookie': cookie + '=' + value + '; HttpOnly; Secure; Path=/; SameSite=Strict; Max-Age=' + seconds
            } })
        }
        if (!authorized(request)) return deny(401)
        if (request.headers.get('authorization') !== 'Bearer voice-lab') return deny(403)
        while (requests.length && requests[0] <= time - 60000) requests.shift()
        if (requests.length >= 90) return deny(429)
        requests.push(time)
        if (path === '/api/voice/room' && request.method === 'GET') {
            // No switch to a different room on a guest origin.
            return Response.json({ practice: false, managed: false }, { headers })
        }
        return lab(request)
    }
}
