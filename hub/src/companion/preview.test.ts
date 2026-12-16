import { describe, expect, it } from 'bun:test'
import { chmod, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateKeyPair, SignJWT } from 'jose'
import { type companionLiveGrant, companionBrainSetup, companionRealtimeSetup, companionTrialSetup } from '@hapi/protocol'
import { createPreview, filterPreviewRead, previewLogin, readVoiceKey, readVoiceTrial } from './preview'
import { BrainDesk } from './brain'

const origin = 'https://haqi.example.com'
const example = '/api/voice/room'
function request(path: string, input?: unknown, extra?: Record<string, string>, mode = 'personal') {
    return new Request(origin + path, {
        headers: { 'content-type': 'application/json', authorization: 'Bearer voice-' + mode, origin, ...extra },
        method: input === undefined ? 'GET' : 'POST', body: JSON.stringify(input)
    })
}
function rig() {
    const hits: string[] = []
    const personal = async (path: string, init: RequestInit) => {
        hits.push('personal ' + init.method + ' ' + path)
        if (path === '/api/employees') return Response.json({ employees: [] })
        return Response.json({ available: true, privateToken: 'must not pass through' })
    }
    const practice = async (path: string) => { hits.push('practice ' + path); return Response.json({ text: 'lab' }) }
    const serve = createPreview({ personal, practice, site: '.', origin, socket: '', login: async r =>
        r.headers.has('denied') ? undefined : 'verified' })
    return { hits, serve }
}

describe('companion preview boundary', () => {
    it('accelerates only authenticated personal WAV and retains the original local fallback', async () => {
        const calls: string[] = []
        const personal = async (path: string, init: RequestInit) => {
            calls.push('hub')
            if (init.method === 'GET') return Response.json({ available: true })
            expect(path).toEqual('/api/voice/transcribe?hotwords=test')
            expect(new Uint8Array(init.body as ArrayBuffer)).toEqual(Uint8Array.of(1, 2))
            return Response.json({ text: 'fallback' })
        }
        let available = true
        const serve = createPreview({
            origin, site: '.', socket: '', personal, login: async req =>
                req.headers.has('denied') ? undefined : 'verified',
            // The practice room transcribes on its own Hub, never on the personal one.
            practice: async path => Response.json(path.startsWith('/api/voice/transcribe') ? { text: 'practice' } : {}),
            trial: { key: 'private-example', expires: Date.now() + 180_000 },
            dictation: {
                warm() { calls.push('warm') },
                async hear(wav, words) {
                    expect(new Uint8Array(wav)).toEqual(Uint8Array.of(1, 2))
                    expect(words).toEqual(['test'])
                    calls.push('hear')
                    return available ? 'quick' : undefined
                }
            }
        })
        function ask(mode: string, extra: Record<string, string> = {}) {
            return serve(new Request(origin + '/api/voice/transcribe?hotwords=test', {
                method: 'POST', headers: { origin, authorization: 'Bearer voice-' + mode, 'content-type': 'audio/wav', ...extra },
                body: Uint8Array.of(1, 2)
            }))
        }
        expect((await ask('trial')).status).toBe(403)
        expect((await ask('personal', { denied: 'yes' })).status).toBe(401)
        expect(calls).toEqual([])
        expect((await serve(request('/api/voice/dictation'))).status).toBe(200)
        expect(await (await ask('personal')).json()).toEqual({ text: 'quick' })
        expect(await (await ask('lab')).json()).toEqual({ text: 'practice' })
        expect(await (await ask('personal', { 'content-type': 'audio/webm' })).json()).toEqual({ text: 'fallback' })
        available = false
        expect(await (await ask('personal')).json()).toEqual({ text: 'fallback' })
        expect(calls).toEqual(['warm', 'hub', 'hear', 'hub', 'hear', 'hub'])
    })
    it('serves the fresh voice entry on network-only URLs without opening a public workspace', async () => {
        const site = await mkdtemp(join(tmpdir(), 'voice-test-'))
        try {
            await Bun.write(join(site, 'companion.html'), '<title>Voice</title>')
            const serve = createPreview({ origin, site, socket: '', login: async () => undefined,
                personal: async () => { throw Error('No calls expected') } })
            for (const path of ['/share/voice', '/share/voice/live', '/share/voice/lab', '/share/voice/lab/', '/companion', '/companion/lab']) {
                const page = await serve(request(path))
                expect(await page.text()).toBe('<title>Voice</title>')
                expect(page.headers.get('cache-control')).toContain('no-store')
            }
            const update = await serve(request('/sw.js'))
            expect(update.headers.get('content-type')).toContain('javascript')
            expect(await update.text()).toContain('unregister()')
            expect((await serve(request('/share/voice/api/sessions'))).status).toBe(404)
            expect((await serve(request(example))).status).toBe(401)
            expect((await serve(request('/api/sessions'))).status).toBe(401)
        } finally { await rm(site, { recursive: true, force: true }) }
    })
    it('pins app, issuer, expiry and owner; a service token also requires a timed second proof', async () => {
        const keys = await generateKeyPair('RS256')
        const team = 'https://example.cloudflareaccess.com'
        const email = 'person@example.com'
        const proof = 'a'.repeat(48)
        const login = previewLogin(team, 'voice-aud', email,
            { identity: 'test', proof, expires: Date.now() + 60000 }, async () => keys.publicKey)
        async function verify(data: object, audience = 'voice-aud', age = '5m', provided = '') {
            const jwt = await new SignJWT({ type: 'app', ...data }).setProtectedHeader({ alg: 'RS256' })
                .setIssuedAt().setIssuer(team).setAudience(audience).setExpirationTime(age).sign(keys.privateKey)
            return login(request(example, undefined, { 'cf-access-jwt-assertion': jwt, 'x-preview-test': provided }))
        }
        const person = { sub: 'person', email }
        expect(await verify(person)).toBeTruthy()
        expect(await login(request(example, undefined, { 'cf-access-authenticated-user-email': email }))).toBeUndefined()
        expect(await verify({ ...person, email: 'other@example.com' })).toBeUndefined()
        expect(await verify(person, 'unrelated')).toBeUndefined()
        expect(await verify(person, 'voice-aud', '-1m')).toBeUndefined()
        expect(await verify({ type: 'org', ...person })).toBeUndefined()
        expect(await verify({ common_name: 'test' })).toBeUndefined()
        expect(await verify({ common_name: 'test' }, 'voice-aud', '5m', proof)).toBeTruthy()
        expect(await verify({ common_name: 'other' }, 'voice-aud', '5m', proof)).toBeUndefined()
    })
    it('does not proxy generic auth, raw messages, tools, cross-site or unsigned requests', async () => {
        const { serve, hits } = rig()
        expect((await serve(request(example, undefined, { denied: 'yes' }))).status).toBe(401)
        expect((await serve(request(example, undefined, { origin: 'https://other.example.com' }))).status).toBe(403)
        for (const path of ['/api/auth', '/api/sessions/s/messages', '/api/tasks', '/api/voice/live-token', '/api/employees']) {
            expect((await serve(request(path, {}))).status).toBe(403)
        }
        expect(hits).toHaveLength(0)
    })
    it('requires a private trial file, expires across restarts and rejects an unbounded window', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'voice-trial-'))
        const file = join(dir, 'trial.json')
        const config = { key: 'example', expires: Date.now() + 360000 }
        try {
            await Bun.write(file, JSON.stringify(config))
            await chmod(file, 0o644)
            await expect(readVoiceTrial(file)).rejects.toThrow('private file')
            await chmod(file, 0o600)
            expect(await readVoiceTrial(file)).toEqual(config)
            await symlink(file, file + '-link')
            await expect(readVoiceTrial(file + '-link')).rejects.toThrow('private file')
            await Bun.write(file, JSON.stringify({ ...config, expires: Date.now() - 1 }))
            expect(await readVoiceTrial(file)).toBeUndefined()
            await Bun.write(file, JSON.stringify({ ...config, expires: Date.now() + 100_000_000 }))
            await expect(readVoiceTrial(file)).rejects.toThrow('unbounded')
        } finally { await rm(dir, { recursive: true, force: true }) }
    })
    it('reads a long-lived key only from a private file, without an expiry', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'voice-key-'))
        const file = join(dir, 'key.json')
        try {
            expect(await readVoiceKey(undefined)).toBeUndefined()
            await Bun.write(file, JSON.stringify({ key: 'example-key-with-enough-length' }))
            await chmod(file, 0o644)
            await expect(readVoiceKey(file)).rejects.toThrow('private file')
            await chmod(file, 0o600)
            expect(await readVoiceKey(file)).toEqual({ key: 'example-key-with-enough-length', expires: Number.MAX_SAFE_INTEGER })
            await Bun.write(file, JSON.stringify({ key: 'short' }))
            await expect(readVoiceKey(file)).rejects.toThrow('Invalid key file')
        } finally { await rm(dir, { recursive: true, force: true }) }
    })
    it('keeps credentials out of normal rooms and blocks all workspace APIs in a voice trial', async () => {
        let hits = 0
        const unused = async () => { hits++; throw new Error('Unexpected dispatch') }
        const trial = { key: 'private-example', expires: Date.now() + 180_000 }
        const serve = createPreview({ origin, site: '.', socket: '', personal: unused, trial,
            practice: async () => unused(), login: async r => r.headers.has('denied') ? undefined : 'user' })
        const path = '/api/voice/live-token'
        const header = { 'x-companion-room': 'trial' }
        expect(await (await serve(request(example, undefined, {}, 'lab'))).json()).toMatchObject({ trial: false })
        for (const mode of ['personal', 'lab']) {
            expect((await serve(request(path, {}, header, mode))).status).toBe(403)
        }
        expect((await serve(request(path, {}, { ...header, denied: 'yes' }, 'trial'))).status).toBe(401)
        expect((await serve(request(path, {}, {}, 'trial'))).status).toBe(403)
        expect((await serve(request(path, {}, { ...header, origin: 'https://other.example.com' }, 'trial'))).status).toBe(403)
        for (const route of ['/api/sessions', '/api/tasks', '/api/voice/dictation', '/api/voice/companion', '/api/voice/transcribe', '/api/voice/speech']) {
            expect((await serve(request(route, undefined, {}, 'trial'))).status).toBe(403)
            expect((await serve(request(route, {}, {}, 'trial'))).status).toBe(403)
        }
        expect(hits).toBe(0)
        expect(await (await serve(request(example, undefined, {}, 'trial'))).json()).toEqual({ trial: true, practice: false })
        trial.expires = Date.now() - 1
        expect((await serve(request(path, {}, header, 'trial'))).status).toBe(410)
        expect((await serve(request(example, undefined, {}, 'trial'))).status).toBe(410)
        expect((await serve(request(example))).status).toBe(200)
    })
    it('issues only a one-use, bounded grant with the full trial setup; limits rapid retries', async () => {
        const unused = async () => { throw new Error('Unexpected dispatch') }
        const trial = { key: 'private-example', expires: Date.now() + 180_000 }
        const serve = createPreview({ origin, site: '.', socket: '', personal: unused, login: async () => 'user', trial })
        const issue = (room = 'trial') => serve(request('/api/voice/live-token', {}, { 'x-companion-room': room }, 'trial'))
        const saved = globalThis.fetch
        const calls: Request[] = []
        try {
            globalThis.fetch = (async (url: string, init: RequestInit) => {
                calls.push(new Request(url, init))
                return Response.json({ name: 'auth_tokens/example', secret: trial.key })
            }) as typeof fetch
            expect((await issue('custom')).status).toBe(403)
            for (const room of ['trial', 'realtime', 'trial']) {
                expect(await (await issue(room)).json()).toEqual({ name: 'auth_tokens/example' })
            }
            expect((await issue()).status).toBe(429)
            expect((await issue('realtime')).status).toBe(429)
            expect(calls).toHaveLength(3)
            expect(calls[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/auth_tokens')
            expect(calls[0].headers.get('x-goog-api-key')).toBe(trial.key)
            const grant = await calls[0].json() as ReturnType<typeof companionLiveGrant>
            expect(grant.uses).toBe(1)
            expect(grant.bidiGenerateContentSetup).toEqual(companionTrialSetup)
            const direct = await calls[1].json() as ReturnType<typeof companionLiveGrant>
            expect(direct.uses).toBe(1)
            expect(direct.bidiGenerateContentSetup).toEqual(companionRealtimeSetup)
            expect(direct.bidiGenerateContentSetup).not.toHaveProperty('tools')
            expect(Date.parse(grant.expireTime)).toBe(trial.expires)
            expect(Date.parse(grant.newSessionExpireTime)).toBeLessThanOrEqual(Date.now() + 60000)
        } finally { globalThis.fetch = saved }
    })
    it('keeps the personal hub read-only and never forwards a decision made in another workspace', async () => {
        const { serve, hits } = rig()
        const path = '/api/voice/companion'
        const body = { question: '数字员工', history: [] }
        const result = await serve(request(path, body))
        expect(await result.json()).toMatchObject({ receipt: { outcome: 'read' } })
        const approval = await serve(request(path, { decision: 'apply', confirmation: crypto.randomUUID() }))
        expect(await approval.json()).toMatchObject({ receipt: { outcome: 'blocked' } })
        await serve(request(path, body, {}, 'lab'))
        expect(hits).toEqual(['personal GET /api/employees', 'practice /api/voice/companion'])
    })
    it('drops extra response fields and strips paths, credentials, closed records and task metadata', async () => {
        const { serve } = rig()
        const reply = await serve(request('/api/voice/dictation'))
        expect(await reply.json()).toEqual({ available: true })
        expect(reply.headers.get('cache-control')).toContain('no-store')
        const record = { id: 's', active: true, thinking: false, pendingRequestsCount: 0,
            metadata: { name: 'secret value', path: '/private', file: 'private' } }
        const first = JSON.stringify(filterPreviewRead('/api/sessions', { sessions: [record, { ...record, id: 'old', active: false }] }))
        expect(first).not.toMatch(/private|secret|old/)
        const data = filterPreviewRead('/api/tasks', {
            tasks: [{ id: 'x', name: 'work', status: 'active', guide: { state: 'ready' }, files: ['private'] }]
        })
        expect(JSON.stringify(data)).not.toContain('private')
    })

    it('opens the brain only to the owner\'s personal room, with a MINIMAL tool grant', async () => {
        const woke: string[] = []
        const desk = new BrainDesk({
            wake: async text => { woke.push(text); return { sessionId: 's1' } },
            messages: async () => []
        })
        const trial = { key: 'private-example', expires: Date.now() + 180_000 }
        const serve = createPreview({ origin, site: '.', socket: '', personal: async () => Response.json({}), practice: async () => Response.json({}),
            login: async r => r.headers.has('denied') ? undefined : 'user', trial, brain: desk })
        const callId = '00000000-0000-4000-8000-000000000001'
        const ask = (mode: string, extra: Record<string, string> = {}) =>
            serve(request('/api/voice/brain', { question: '有什么等我处理', callId }, extra, mode))
        expect((await ask('personal', { denied: 'yes' })).status).toBe(401)
        expect((await ask('trial')).status).toBe(403)
        expect((await ask('lab')).status).toBe(403)
        expect((await serve(request('/api/voice/brain', { question: '', callId }))).status).toBe(400)
        expect(await (await serve(request(example))).json()).toEqual({ practice: true, trial: true, brain: true })
        expect(await (await serve(request(example, undefined, {}, 'lab'))).json()).toEqual({ practice: true, trial: false, brain: false })
        const asked = await (await ask('personal')).json() as { id: string; version: number }
        expect(woke[0]).toContain(`rid=${asked.id}]`)
        const read = await serve(request(`/api/voice/brain/${asked.id}?since=0&wait=0`))
        expect(await read.json()).toMatchObject({ id: asked.id })
        expect((await serve(request(`/api/voice/brain/${asked.id}`, undefined, {}, 'lab'))).status).toBe(403)
        const cancel = await serve(new Request(origin + `/api/voice/brain/${asked.id}`, {
            method: 'DELETE', headers: { authorization: 'Bearer voice-personal', origin }
        }))
        expect(await cancel.json()).toMatchObject({ status: 'cancelled' })
        expect((await serve(request('/api/voice/brain/end', { callId }))).status).toBe(200)
        const saved = globalThis.fetch
        const grants: Request[] = []
        try {
            globalThis.fetch = (async (url: string, init: RequestInit) => {
                grants.push(new Request(url, init))
                return Response.json({ name: 'auth_tokens/example' })
            }) as typeof fetch
            const token = (mode: string) => serve(request('/api/voice/live-token', {}, { 'x-companion-room': 'brain' }, mode))
            expect((await token('trial')).status).toBe(403)
            expect((await token('lab')).status).toBe(403)
            expect((await token('personal')).status).toBe(200)
            const grant = await grants[0].json() as ReturnType<typeof companionLiveGrant>
            expect(grant.bidiGenerateContentSetup).toEqual(companionBrainSetup)
        } finally { globalThis.fetch = saved }
    })
})
