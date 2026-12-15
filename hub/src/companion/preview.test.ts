import { describe, expect, it } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateKeyPair, SignJWT } from 'jose'
import { createPreview, filterPreviewRead, previewLogin } from './preview'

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
    it('serves the fresh voice entry on network-only URLs without opening a public workspace', async () => {
        const site = await mkdtemp(join(tmpdir(), 'voice-test-'))
        try {
            await Bun.write(join(site, 'companion.html'), '<title>Voice</title>')
            const serve = createPreview({ origin, site, socket: '', login: async () => undefined,
                personal: async () => { throw Error('No calls expected') } })
            for (const path of ['/share/voice', '/share/voice/lab', '/share/voice/lab/', '/companion', '/companion/lab']) {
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
    it('keeps the practice room local even with a managed cloud provider', async () => {
        const unused = async () => { throw new Error('Unexpected dispatch') }
        const serve = createPreview({
            origin, site: '.', socket: '', personal: unused, practice: async () => unused(),
            login: async () => 'verified', geminiKey: 'test'
        })
        const result = await serve(request(example, undefined, {}, 'lab'))
        expect(await result.json()).toMatchObject({ managed: false })
        const grant = await serve(request('/api/voice/live-token', {}, { 'x-companion-room': 'preview' }, 'lab'))
        expect(grant.status).toBe(403)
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
})
