import { createHash, timingSafeEqual } from 'node:crypto'
import { lstat, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { z } from 'zod'
import { companionBrainSetup, companionLiveGrant, companionRealtimeSetup, companionTrialSetup } from '@hapi/protocol'
import { companionResponse } from '../web/routes/companionChat'
import { consultInput, type BrainDesk } from './brain'
import { idSchema, labelOf } from './workspace'

type Login = (request: Request) => Promise<string | undefined>
type Hub = (path: string, init: RequestInit) => Promise<Response>
type Config = {
    login: Login
    personal: Hub
    practice?: Hub
    mateSharesHub?: boolean
    site: string
    socket: string
    origin: string
    trial?: { key: string; expires: number }
    /** 只给本人个人区：问 HAQI 里常驻的小哈员工会话。练习区和试音凭证都碰不到。 */
    brain?: BrainDesk
    speak?: (text: string, signal: AbortSignal) => Promise<Uint8Array>
    dictation?: {
        warm: () => void
        hear: (wav: ArrayBuffer, hotwords: string[], signal: AbortSignal) => Promise<string | undefined>
    }
}

const digest = (value: string) => createHash('sha256').update(value).digest()

const trialFile = z.object({ key: z.string().trim().min(1), expires: z.number().int().positive() }).strict()

/** An absolute expiry survives restarts. Reject symlinks and readable-by-others
 * credentials, and never include the file contents in an error. */
export async function readVoiceTrial(file?: string): Promise<Config['trial']> {
    if (!file) return undefined
    const stats = await lstat(file)
    if (!stats.isFile() || (stats.mode & 0o077)) throw Error('Trial requires a private file')
    const value = trialFile.safeParse(await Bun.file(file).json().catch(() => null))
    if (!value.success || value.data.expires > Date.now() + 86_400_000) throw Error('Invalid or unbounded trial')
    return value.data.expires > Date.now() ? value.data : undefined
}

const keyFile = z.object({ key: z.string().trim().min(20) }).strict()

/**
 * A long-lived Gemini key on a billed project (paid tier: inputs are not used to improve Google products).
 * Same file rules as the trial: a private regular file, never a symlink. The key never leaves this process;
 * browsers only receive single-use, setup-locked tokens. Rotate by replacing the file and restarting.
 */
export async function readVoiceKey(file?: string): Promise<Config['trial']> {
    if (!file) return undefined
    const stats = await lstat(file)
    if (!stats.isFile() || (stats.mode & 0o077)) throw Error('Key requires a private file')
    const value = keyFile.safeParse(await Bun.file(file).json().catch(() => null))
    if (!value.success) throw Error('Invalid key file')
    return { key: value.data.key, expires: Number.MAX_SAFE_INTEGER }
}

/** Pin the team, the application audience and the individual account. Edge access
 * by itself (including a service token) never grants access to work records. */
export function previewLogin(
    issuer: string, audience: string, owner: string,
    test?: { identity: string; proof: string; expires: number },
    verify?: JWTVerifyGetKey
): Login {
    if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) ||
        !audience || !owner.includes('@') || (test && (!test.identity || test.proof.length < 40))) {
        throw new Error('Invalid preview access policy')
    }
    const key = verify ?? createRemoteJWKSet(new URL(issuer + '/cdn-cgi/access/certs'), { timeoutDuration: 5000 })
    return async req => {
        const token = req.headers.get('cf-access-jwt-assertion')
        if (!token) return
        try {
            const { payload } = await jwtVerify(token, key, { issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp', 'iat'] })
            if (payload.type !== 'app') return
            if (payload.sub && typeof payload.email === 'string' &&
                payload.email.toLowerCase() === owner.toLowerCase() && !payload.common_name) {
                return digest('user:' + payload.sub).toString('hex')
            }
            if (test && Date.now() < test.expires && payload.common_name === test.identity &&
                timingSafeEqual(digest(req.headers.get('x-preview-test') ?? ''), digest(test.proof))) {
                return digest('test:' + test.identity).toString('hex')
            }
        } catch { return }
        return undefined
    }
}

/** Only talk to a fixed loopback Hub. Neither auth credential is ever sent to a browser. */
export function previewHub(port: number, loadCredential: () => Promise<string>): Hub {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid port')
    const base = 'http://127.0.0.1:' + port
    let token: Promise<string> | undefined
    let expires = 0
    async function login() {
        const response = await fetch(base + '/api/auth', {
            redirect: 'error', method: 'POST', signal: AbortSignal.timeout(5000),
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ accessToken: await loadCredential() })
        })
        if (!response.ok) throw Error('Login unavailable')
        return z.object({ token: z.string().min(1) }).parse(await response.json()).token
    }
    return async (path, init) => {
        if (!path.startsWith('/api/') || path.includes('..') || path.includes('\\')) throw Error('Bad route')
        if (!token || Date.now() >= expires) {
            expires = Date.now() + 12 * 60_000
            token = login().catch(error => { token = undefined; throw error })
        }
        const headers = new Headers(init.headers)
        headers.set('authorization', 'Bearer ' + await token)
        const result = await fetch(base + path, { ...init, headers, redirect: 'error' })
        if (result.status === 401) token = undefined // Never retry a submission.
        return result
    }
}

const permissions = {
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' https://generativelanguage.googleapis.com wss://generativelanguage.googleapis.com; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'"
}
const json = (data: unknown) => Response.json(data, { headers: permissions })
const fail = (status = 404) => new Response(null, { status, headers: permissions })
const timeout = (request: Request, ms: number) => AbortSignal.any([request.signal, AbortSignal.timeout(ms)])

const name = z.string().transform(s => labelOf(s, 120))
const meta = z.object({ name: name.nullish() }).nullish()
const session = z.object({ id: idSchema, active: z.boolean(), thinking: z.boolean(), metadata: meta })
const summary = session.extend({
    pendingRequestsCount: z.number().int().nonnegative(),
    pendingQuestionsCount: z.number().int().nonnegative().optional()
})
const detail = session.extend({
    agentState: z.object({ requests: z.record(z.string(), z.object({ tool: z.string().optional() })).nullish() }).nullish(),
    todos: z.array(z.object({ id: z.string(), status: z.string(), content: name })).nullish()
})
const phase = z.object({ phase: z.string() })
const task = z.object({
    id: idSchema, name, status: z.string(), guide: z.object({ state: z.string() }), run: phase.nullish()
})
const taskDetail = task.extend({
    acceptance: z.array(z.object({ id: z.string(), text: name })),
    run: phase.extend({
        decisions: z.array(z.object({ answer: z.unknown().transform(v => v === null ? null : true), asked: z.boolean().optional(), id: z.string(), question: name })),
        signals: z.array(z.object({ type: z.string().optional(), kind: z.string(), key: z.string() })),
        review: z.object({ round: z.number(), results: z.array(z.object({
            criterionId: z.string(), status: z.string(), evidence: name
        })) }).nullish()
    }).nullish()
})

// Project the tiny read model needed by the avatar. No raw session, references
// to files, agent variables, API tokens, user profile or transcript cross this port.
export function filterPreviewRead(path: string, value: unknown) {
    if (path === '/api/sessions') {
        const { sessions } = z.object({ sessions: z.array(summary) }).parse(value)
        return { sessions: sessions.filter(s => s.active) }
    }
    if (path === '/api/tasks') {
        const { tasks } = z.object({ tasks: z.array(task) }).parse(value)
        return { tasks: tasks.filter(t => ['active', 'guiding'].includes(t.status)) }
    }
    if (path.startsWith('/api/sessions/')) return z.object({ session: detail }).parse(value)
    if (path.startsWith('/api/tasks/')) return z.object({ task: taskDetail }).parse(value)
    throw Error('Unexpected route')
}

export function speechText(text: string) {
    return text.replace(/[\[\]\p{Cc}\u2028\u2029]/gu, ' ').replace(/\bHAQI\b/g, '哈气')
}

export async function macSpeech(text: string, signal: AbortSignal) {
    const dir = await mkdtemp(join(tmpdir(), 'voice-'))
    const path = join(dir, 'reply.wav')
    try {
        signal.throwIfAborted()
        const child = Bun.spawn(['/usr/bin/say', '-v', 'Tingting', '-r', '210', '-o', path, '--file-format=WAVE', '--data-format=LEI16@24000'], {
            stdin: new Blob([speechText(text)]),
            stdout: 'ignore', stderr: 'ignore'
        })
        const stop = () => child.kill()
        signal.addEventListener('abort', stop, { once: true })
        try {
            if (await child.exited !== 0) throw Error('Speech unavailable')
            signal.throwIfAborted()
            return await readFile(path)
        } finally {
            signal.removeEventListener('abort', stop)
        }
    } finally { await rm(dir, { recursive: true, force: true }) }
}

const reads = /^\/api\/(?:employees|groups|schedules|machines|tasks\?view=summary|sessions|(?:sessions|tasks)\/[A-Za-z0-9_-]{1,128})$/
const views = /^\/api\/(?:tasks|sessions)(?:\/[A-Za-z0-9_-]{1,128})?$/
const speech = z.object({ text: z.string().trim().min(1).max(680) }).strict()

// Old HAQI builds send /companion navigations to their cached /index.html,
// even for an online device. /share/ is a network-only route in those builds.
// Only the dedicated preview host serves this retirement script.
const retireWorker = [
    'self.addEventListener("install", e => e.waitUntil(self.skipWaiting()))',
    'self.addEventListener("activate", e => e.waitUntil(self.clients.claim().then(() => self.registration.unregister())))'
].join(';\n')
const entry = /^\/(?:share\/voice\/live|(?:share\/voice|companion)(?:\/lab)?)\/?$/

export function createPreview(config: Config) {
    let speaking = 0
    const grants: number[] = []
    // Every room shares one key, one rate limit and one absolute deadline.
    async function liveToken(request: Request, trial: NonNullable<Config['trial']>,
        setup: Parameters<typeof companionLiveGrant>[0], now: number) {
        while (grants.length && grants[0] < now - 60000) grants.shift()
        if (grants.length >= 3) return fail(429)
        grants.push(now)
        const grant = companionLiveGrant(setup, now)
        grant.expireTime = new Date(Math.min(trial.expires, now + 600_000)).toISOString()
        const result = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
            headers: { 'x-goog-api-key': trial.key, 'content-type': 'application/json' },
            method: 'POST', redirect: 'error', signal: timeout(request, 8000),
            body: JSON.stringify(grant)
        })
        if (!result.ok) return fail(result.status === 429 ? 429 : 502)
        return json(z.object({ name: z.string().startsWith('auth_tokens/') }).parse(await result.json()))
    }
    // The brain room: only the verified owner, only the personal workspace.
    async function brain(request: Request, path: string, query: URLSearchParams, who: string) {
        const desk = config.brain
        if (!desk) return fail(404)
        const owner = 'personal:' + who
        if (request.method === 'POST' && path === '/api/voice/brain') {
            const parsed = consultInput.safeParse(await request.json().catch(() => null))
            if (!parsed.success) return fail(400)
            const asked = desk.ask(owner, parsed.data)
            return asked === 'busy' ? fail(429) : json(asked)
        }
        if (request.method === 'POST' && path === '/api/voice/brain/end') {
            const parsed = z.object({ callId: z.string().uuid() }).strict().safeParse(await request.json().catch(() => null))
            if (!parsed.success) return fail(400)
            desk.endCall(owner, parsed.data.callId)
            return json({ ok: true })
        }
        const id = /^\/api\/voice\/brain\/([0-9a-f-]{36})$/.exec(path)?.[1]
        if (!id) return fail(404)
        if (request.method === 'DELETE') {
            const view = desk.cancel(owner, id)
            return view ? json(view) : fail(404)
        }
        if (request.method !== 'GET') return fail(405)
        const since = Math.max(0, Number(query.get('since')) || 0)
        const wait = Math.min(25_000, Math.max(0, Number(query.get('wait')) || 0))
        const view = await desk.wait(owner, id, since, wait, request.signal)
        return view ? json(view) : fail(404)
    }
    async function api(request: Request, path: string, query: URLSearchParams) {
        if (request.headers.get('origin') && request.headers.get('origin') !== config.origin) return fail(403)
        if (request.headers.get('sec-fetch-site') === 'cross-site') return fail(403)
        const who = await config.login(request)
        if (!who) return fail(401)
        const marker = request.headers.get('authorization')
        const lab = marker === 'Bearer voice-lab'
        const post = request.method === 'POST'
        const get = request.method === 'GET'
        const now = Date.now()
        const trial = config.trial && config.trial.expires > now + 60_000 ? config.trial : undefined
        if (marker === 'Bearer voice-trial') {
            // The trial does not proxy even dictation or text-to-speech. Route
            // this before selecting a Hub so the scope cannot grow by accident.
            if (!trial) return fail(410)
            if (get && path === '/api/voice/room') return json({ trial: true, practice: false })
            const room = request.headers.get('x-companion-room')
            if (!post || path !== '/api/voice/live-token' || (room !== 'trial' && room !== 'realtime')) return fail(403)
            return await liveToken(request, trial, room === 'realtime' ? companionRealtimeSetup : companionTrialSetup, now)
        }
        if (!lab && marker !== 'Bearer voice-personal') return fail(403)
        const work = lab ? config.practice : config.personal
        if (!work || (lab && work === config.personal)) return fail(403)
        if (get && path === '/api/voice/room') {
            return json({ practice: Boolean(config.practice), trial: !lab && Boolean(trial), brain: !lab && Boolean(config.brain && trial) })
        }
        if (!lab && path.startsWith('/api/voice/brain')) return await brain(request, path, query, who)
        if (!lab && post && path === '/api/voice/live-token' && request.headers.get('x-companion-room') === 'brain') {
            // The brain room needs both the owner's workspace and the cloud voice.
            if (!trial || !config.brain) return fail(410)
            return await liveToken(request, trial, companionBrainSetup, now)
        }
        if (post && path === '/api/voice/speech') {
            if (!config.speak) return fail(404)
            const parsed = speech.safeParse(await request.json().catch(() => null))
            if (!parsed.success) return fail(400)
            if (speaking >= 2) return fail(429)
            speaking++
            try {
                const audio = await config.speak(parsed.data.text, timeout(request, 6500))
                return new Response(new Uint8Array(audio), { headers: { ...permissions, 'Content-Type': 'audio/wav' } })
            } finally { speaking-- }
        }
        if ((post && path === '/api/voice/transcribe') || (get && path === '/api/voice/dictation')) {
            const params = new URLSearchParams()
            const hotwords = (query.get('hotwords') ?? '').slice(0, 500)
            if (post) params.set('hotwords', hotwords)
            const body = post ? await request.arrayBuffer() : undefined
            const dictation = lab ? undefined : config.dictation
            if (get) dictation?.warm()
            if (body && dictation && request.headers.get('content-type') === 'audio/wav') {
                const text = await dictation.hear(body, hotwords.split(',').filter(Boolean), request.signal)
                request.signal.throwIfAborted()
                if (text !== undefined) return json({ text })
            }
            const response = await work(path + (post ? '?' + params : ''), {
                method: request.method,
                body,
                headers: { 'Content-Type': request.headers.get('content-type') ?? 'application/octet-stream' },
                signal: timeout(request, 21000)
            })
            if (!response.ok) return fail(response.status)
            const answer = post ? z.object({ text: z.string().max(4000) }) : z.object({ available: z.boolean() })
            return json(answer.parse(await response.json()))
        }
        if (post && path === '/api/voice/companion') {
            // The practice Hub has its own DB, login and no execution machine.
            const result = lab ? await work(path, {
                method: 'POST', body: await request.arrayBuffer(), headers: { 'content-type': 'application/json' },
                signal: timeout(request, 26000)
            }) : await companionResponse(request, config.socket, {
                owner: 'personal:' + who, policy: { write: false, transcript: false }, mateSharesHub: config.mateSharesHub,
                dispatch: async (route, init) => {
                    if (init.method !== 'GET' || init.body || !reads.test(route)) return fail(403)
                    return work(route, { method: 'GET', signal: timeout(request, 8000) })
                }
            })
            return new Response(result.body, { status: result.status, headers: { ...permissions, 'Content-Type': 'application/json' } })
        }
        if (get && views.test(path)) {
            const response = await work(path === '/api/tasks' ? path + '?view=summary' : path,
                { method: 'GET', signal: timeout(request, 8000) })
            if (!response.ok) return fail(response.status)
            return json(filterPreviewRead(path, await response.json()))
        }
        return fail(403)
    }
    return async function serve(req: Request): Promise<Response> {
        try {
            const { pathname, searchParams } = new URL(req.url)
            if (pathname.startsWith('/api/')) return await api(req, pathname, searchParams)
            if (!['GET', 'HEAD'].includes(req.method)) return fail(405)
            if (pathname === '/sw.js') return new Response(retireWorker, {
                headers: { ...permissions, 'Content-Type': 'text/javascript; charset=utf-8' }
            })
            if (pathname === '/') return new Response(null, { status: 302, headers: { ...permissions, location: '/share/voice' } })
            const file = entry.test(pathname) ? 'companion.html'
                : /^\/(?:icon\.svg|assets\/[\w.-]+\.(?:js|css|woff2?|svg|png))$/.test(pathname) ? pathname.slice(1) : null
            if (!file) return fail()
            const asset = Bun.file(join(config.site, file))
            if (!await asset.exists()) return fail()
            return new Response(asset, { headers: { ...permissions, 'Content-Type': asset.type } })
        } catch { return fail(502) }
    }
}
