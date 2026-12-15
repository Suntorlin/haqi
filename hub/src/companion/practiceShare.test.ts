import { describe, expect, it } from 'bun:test'
import { createPracticeShare } from './practiceShare'

const origin = 'https://voice.example.com'
const invite = 'a'.repeat(43)
const entry = '/api/voice/invite'
const room = '/api/voice/room'
const answer = '/api/voice/companion'
const expires = 120000

function fixture() {
    const hits: string[] = []
    let time = 10000
    const handle = createPracticeShare({
        origin, site: '.', invite, expires,
        practice: async path => {
            hits.push(path)
            return Response.json({ available: true, text: '已从练习区读取' })
        }
    }, () => time)
    const request = (path: string, headers?: Record<string, string>, method = 'GET') =>
        handle(new Request(origin + path, { method, headers: {
            origin, authorization: 'Bearer voice-lab', ...headers
        } }))
    async function join() {
        const response = await request(entry, { 'x-voice-invite': invite }, 'POST')
        return { response, cookie: response.headers.get('set-cookie')?.split(';')[0] ?? '' }
    }
    return { request, join, hits, advance: (t: number) => { time += t } }
}

describe('temporary voice practice link', () => {
    it('does not exchange a link on GET, with a missing/wrong code, or from outside the origin', async () => {
        const { request, hits } = fixture()
        const proof = { 'x-voice-invite': invite }
        expect((await request(entry + '?code=' + invite, proof)).status).toBe(405)
        expect((await request(entry, {}, 'POST')).status).toBe(401)
        expect((await request(entry, { 'x-voice-invite': 'b'.repeat(43) }, 'POST')).status).toBe(401)
        for (const key of ['host', 'origin', 'sec-fetch-site']) {
            const headers = { ...proof, [key]: key === 'sec-fetch-site' ? 'cross-site' : 'other.example.com' }
            expect((await request(entry, headers, 'POST')).status).toBe(403)
        }
        expect((await request(room, proof)).status).toBe(401)
        expect((await request(answer, proof, 'POST')).status).toBe(401)
        expect(hits).toHaveLength(0)
    })
    it('authenticates with an expiring host-only cookie, never with an invitation as a bearer', async () => {
        const { request, join, advance } = fixture()
        const { response, cookie } = await join()
        expect(response.status).toBe(204)
        expect(response.headers.get('set-cookie')).toContain('HttpOnly; Secure; Path=/; SameSite=Strict')
        expect(cookie).not.toContain(invite)
        expect((await request(room, { cookie: '__Host-voice-practice=' + invite })).status).toBe(401)
        expect(await (await request(room, { cookie })).json()).toEqual({ practice: false, managed: false })
        expect((await request(entry, { cookie, 'x-voice-invite': invite }, 'POST')).headers.has('set-cookie')).toBe(false)
        advance(110000)
        expect((await request(room, { cookie })).status).toBe(410)
        expect((await join()).response.status).toBe(410)
    })
    it('never permits personal mode, the full hub API or a live key on the guest host', async () => {
        const { request, join, hits } = fixture()
        const { cookie } = await join()
        expect((await request('/share/voice')).status).toBe(404)
        expect((await request(answer, { cookie, authorization: 'Bearer voice-personal' }, 'POST')).status).toBe(403)
        expect((await request('/api/auth', { cookie }, 'POST')).status).toBe(403)
        expect((await request('/api/voice/live-token', { cookie, 'x-companion-room': 'preview' }, 'POST')).status).toBe(403)
        expect((await request('/api/sessions/id/messages', { cookie })).status).toBe(403)
        expect((await request('/api/voice/dictation', { cookie })).status).toBe(200)
        expect((await request(answer, { cookie }, 'POST')).status).toBe(200)
        expect(hits).toEqual(['/api/voice/dictation', answer])
    })
    it('limits active devices and expensive requests; resets throttling after a minute', async () => {
        const { request, join, advance } = fixture()
        const { cookie } = await join()
        for (let i = 1; i < 8; i++) expect((await join()).response.status).toBe(204)
        expect((await join()).response.status).toBe(429)
        for (let i = 0; i < 90; i++) expect((await request(room, { cookie })).status).toBe(200)
        expect((await request(room, { cookie })).status).toBe(429)
        advance(60001)
        expect((await request(room, { cookie })).status).toBe(200)
    })
})
