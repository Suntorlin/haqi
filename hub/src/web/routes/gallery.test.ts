import { describe, expect, it } from 'bun:test'
import { Hono } from 'hono'

import { Store } from '../../store'
import type { WebAppEnv } from '../middleware/auth'
import { createGalleryRoutes, keyStatOf, leadOf } from './gallery'
import { createPublicReportsRoutes } from './publicReports'

const MARKDOWN = [
    '# 周报',
    '',
    '净扣 **$22,082**，比上周多 10.6%；订阅现金涨了 48%。',
    '',
    '```stats',
    '433 | 本周报告',
    '*48% | 订阅现金 | 比上周',
    '```'
].join('\n')

function setup(namespace = 'default') {
    const store = new Store(':memory:')
    const report = store.reports.createReport({ namespace: 'default', title: '周报', markdown: MARKDOWN })
    const app = new Hono<WebAppEnv>()
    app.use('/api/*', async (c, next) => {
        c.set('namespace', namespace)
        c.set('userId', 1)
        await next()
    })
    app.route('/api', createGalleryRoutes({
        store,
        getReportPublicBaseUrl: () => ({ value: 'https://reports.example.com', source: 'default', envOverride: false } as never)
    }))
    app.route('/', createPublicReportsRoutes({ store, reportsStorageDir: '/tmp/none' }))
    const put = (body: unknown) => app.request(`http://localhost/api/gallery/${report.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    })
    return { store, app, report, put }
}

describe('gallery', () => {
    it('adds a report for 30 days and lists it with its lead and key number', async () => {
        const { app, put } = setup()
        const before = Date.now()
        const added = await put({})
        expect(added.status).toBe(201)

        const { items } = await (await app.request('http://localhost/api/gallery')).json() as { items: Array<Record<string, unknown>> }
        expect(items).toHaveLength(1)
        const item = items[0]!
        expect(item.lead).toBe('净扣 $22,082，比上周多 10.6%；订阅现金涨了 48%。')
        expect(item.keyStat).toEqual({ value: '48%', label: '订阅现金' })
        expect(item.expiresAt as number).toBeGreaterThanOrEqual(before + 30 * 86_400_000)
        expect(String(item.shareUrl)).toStartWith('https://reports.example.com/share/r/')
    })

    it('a starred report stays on show after its period ends', async () => {
        const { store, report, put } = setup()
        await put({ expiresInDays: 7, starred: true })
        store.reports.putGalleryEntry({ reportId: report.id, namespace: 'default', expiresAt: Date.now() - 1000 })
        expect(store.reports.isOnShow(report.id)).toBe(true)
        await put({ starred: false })
        expect(store.reports.isOnShow(report.id)).toBe(false)
    })

    it('keeps an expired share link open while the report is on show, and only then', async () => {
        const { store, app, report, put } = setup()
        const share = store.reports.createShare({ reportId: report.id, namespace: 'default', expiresAt: Date.now() - 1000 })
        const open = () => app.request(`http://localhost/share/r/${share.token}`)
        expect((await open()).status).toBe(404)

        await put({ expiresInDays: null })
        expect((await open()).status).toBe(200)

        await app.request(`http://localhost/api/gallery/${report.id}`, { method: 'DELETE' })
        expect((await open()).status).toBe(404)
    })

    it('candidates leave out reports already on show and find a report by its share link', async () => {
        const { store, app, report, put } = setup()
        const other = store.reports.createReport({ namespace: 'default', title: '月报', markdown: '' })
        await put({})
        const list = async (q = '') => (await (await app.request(`http://localhost/api/gallery/candidates?q=${encodeURIComponent(q)}`)).json() as { candidates: Array<{ reportId: string; inGallery: boolean }> }).candidates
        expect((await list()).map((c) => c.reportId)).toEqual([other.id])

        const share = store.reports.createShare({ reportId: report.id, namespace: 'default' })
        expect(await list(`https://reports.example.com/share/r/${share.token}`)).toEqual([expect.objectContaining({ reportId: report.id, inGallery: true })])
    })

    it('tells by share link whether a report is on the wall', async () => {
        const { store, app, report, put } = setup()
        const share = store.reports.createShare({ reportId: report.id, namespace: 'default' })
        const look = async () => await (await app.request(`http://localhost/api/gallery/by-token/${share.token}`)).json()
        expect(await look()).toEqual({ reportId: report.id, inGallery: false, starred: false })
        await put({ starred: true })
        expect(await look()).toEqual({ reportId: report.id, inGallery: true, starred: true })
    })

    it('pages candidates by when they were written and counts them by local day', async () => {
        const { store, app } = setup()
        const day = Date.UTC(2026, 11, 7, 2) // 10:00 in UTC+8
        const ids = [0, 1, 2].map((i) => {
            const report = store.reports.createReport({ namespace: 'default', title: `r${i}`, markdown: '' })
            ;(store as unknown as { db: { prepare: (sql: string) => { run: (...a: unknown[]) => void } } }).db
                .prepare('UPDATE reports SET created_at = ? WHERE id = ?').run(day - i * 86_400_000, report.id)
            return report.id
        })
        const get = async (path: string) => await (await app.request(`http://localhost/api/gallery/${path}`)).json() as Record<string, Array<Record<string, unknown>>>
        const first = (await get(`candidates?since=${day - 2 * 86_400_000}&until=${day + 1}&limit=2`)).candidates!
        expect(first.map((c) => c.reportId)).toEqual([ids[0], ids[1]])
        const next = (await get(`candidates?since=${day - 2 * 86_400_000}&until=${day + 1}&limit=2&before=${first[1]!.createdAt}`)).candidates!
        expect(next.map((c) => c.reportId)).toEqual([ids[2]])
        const { days } = await get(`candidates/days?since=${day - 2 * 86_400_000}&until=${day + 1}&tz=480`)
        expect(days).toEqual([{ day: '2026-12-07', count: 1 }, { day: '2026-12-06', count: 1 }, { day: '2026-12-05', count: 1 }])
    })

    it('does not reach a report in another namespace', async () => {
        const { put } = setup('other')
        expect((await put({})).status).toBe(404)
    })
})

describe('gallery card text', () => {
    it('skips headings, callouts and code for the lead', () => {
        expect(leadOf('# T\n\n> [!NOTE]\n> x\n\n```\ncode\n```\n\n结论：上线完成，耗时 3 天。')).toBe('结论：上线完成，耗时 3 天。')
    })

    it('takes the first line when no stats line is marked', () => {
        expect(keyStatOf('~~~stats\n265 | 整页报告 | 37%\n~~~')).toEqual({ value: '265', label: '整页报告' })
        expect(keyStatOf('no stats')).toBeNull()
    })
})
