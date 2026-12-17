import { afterEach, describe, expect, it } from 'bun:test'
import { Hono } from 'hono'
import type { Server } from 'socket.io'

import { Store } from '../../store'
import { RpcRegistry } from '../../socket/rpcRegistry'
import { SSEManager } from '../../sse/sseManager'
import { SyncEngine } from '../../sync/syncEngine'
import { VisibilityTracker } from '../../visibility/visibilityTracker'
import type { WebAppEnv } from '../middleware/auth'
import { createProtocolRoutes } from './protocol'

const engines: Array<{ engine: SyncEngine; sse: SSEManager }> = []

afterEach(() => {
    for (const { engine, sse } of engines.splice(0)) {
        engine.stop()
        sse.stop()
    }
})

/** The protocol routes on a real engine and an in-memory store, as the hub mounts them. */
function setup() {
    const store = new Store(':memory:')
    const sse = new SSEManager(0, new VisibilityTracker())
    // A socket.io stand-in: delivery emits to the CLI namespace; nothing listens in a test.
    const room = { emit: () => true, to: () => room, in: () => room }
    const io = { of: () => room, to: () => room, emit: () => true } as unknown as Server
    const engine = new SyncEngine(store, io, new RpcRegistry(), sse)
    engines.push({ engine, sse })
    const pushed: Array<{ title: string; body: string }> = []
    engine.setPushNotifier(async (_namespace, notice) => { pushed.push(notice) })
    const app = new Hono<WebAppEnv>()
    app.use('*', async (c, next) => {
        c.set('namespace', 'default')
        await next()
    })
    app.route('/api', createProtocolRoutes(() => engine, store, async (path, init) => app.request(path, init)))
    const session = (tag: string, name: string) => {
        const created = engine.getOrCreateSession(tag, { path: '/repo', host: 'mac', name, machineId: 'm1' }, null, 'default')
        engine.handleSessionAlive({ sid: created.id, time: Date.now() })
        return created.id
    }
    const get = async (path: string) => {
        const response = await app.request(`http://localhost${path}`)
        return { status: response.status, body: await response.json() as Record<string, unknown> }
    }
    const post = async (path: string, body: unknown) => {
        const response = await app.request(`http://localhost${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        return { status: response.status, body: await response.json() as Record<string, unknown> }
    }
    return { engine, store, session, get, post, pushed }
}

describe('protocol routes on a real hub', () => {
    it('whoami gives a plain session its role and its short tool list', async () => {
        const { session, get } = setup()
        const id = session('a', '修登录 bug')
        const { status, body } = await get(`/api/protocol/whoami?sessionId=${id}`)
        expect(status).toBe(200)
        expect(body.role).toEqual({ base: 'session', contexts: [] })
        expect(body.tools).toContain('send')
        expect(body.tools).not.toContain('subtask_done')
        expect(String(body.text)).toContain(`Address: session/${id}`)
    })

    it('a session in a task group gets the task tools', async () => {
        const { engine, session, get } = setup()
        const id = session('w', 'worker')
        const task = engine.getTaskService().kernel.create('default', { name: 'task', tag: 'haqi', repoPath: null, machineId: null })
        engine.addGroupMember(task.id, 'default', id)
        const { body } = await get(`/api/protocol/whoami?brief=1&sessionId=${id}`)
        expect(body.role).toEqual({ base: 'session', contexts: ['task'] })
        expect(body.tools).toContain('subtask_done')
    })

    it('find lists sessions with their address, and get reads one', async () => {
        const { session, get } = setup()
        const a = session('a', '修登录 bug')
        const b = session('b', '写周报')
        const found = await get(`/api/protocol/find?sessionId=${a}&kind=session&query=周报`)
        expect(String(found.body.text)).toContain(`session/${b}`)
        expect(String(found.body.text)).not.toContain(`session/${a}`)
        const detail = await get(`/api/protocol/get?sessionId=${a}&ref=session/${b}&turns=2`)
        expect(String(detail.body.text)).toContain('写周报')
        expect(String(detail.body.text)).toContain('Turns: hidden')
    })

    it('refuses with a code and a next step', async () => {
        const { session, get, post } = setup()
        const a = session('a', 'one')
        const b = session('b', 'two')
        const stats = await get(`/api/protocol/stats?sessionId=${a}&view=load`)
        expect(stats.status).toBe(403)
        expect(stats.body).toMatchObject({ code: 'forbidden' })
        expect(String(stats.body.next)).toContain('xiaoha')
        const send = await post('/api/protocol/send', { sessionId: a, to: `session/${b}`, kind: 'tell', text: 'hi' })
        expect(send.status).toBe(403)
        expect(send.body).toMatchObject({ code: 'forbidden' })
        const bad = await post('/api/protocol/send', { sessionId: a, to: 'http://x', text: 'hi' })
        expect(bad.body).toMatchObject({ code: 'invalid' })
    })

    it('send to=user and ask_user reach the user as a push', async () => {
        const { session, post, pushed } = setup()
        const a = session('a', '部署')
        const sent = await post('/api/protocol/send', { sessionId: a, to: 'user', kind: 'notify', text: '请确认部署' })
        expect(sent.status).toBe(200)
        const asked = await post('/api/protocol/ask_user', { sessionId: a, question: '先部署哪个？', options: ['dev', 'prod'], recommended: 'dev' })
        expect(asked.status).toBe(200)
        expect(pushed.map((notice) => notice.body)).toEqual(['请确认部署', '先部署哪个？ 1. dev（推荐） 2. prod'])
    })

    it('a task lead and its worker reach each other through the task group timeline', async () => {
        const { engine, session, post } = setup()
        const lead = session('lead', 'lead')
        const worker = session('worker', 'worker')
        const task = engine.getTaskService().kernel.create('default', { name: 'task', tag: 'haqi', repoPath: null, machineId: null })
        engine.addGroupMember(task.id, 'default', lead)
        engine.addGroupMember(task.id, 'default', worker)
        const sent = await post('/api/protocol/send', { sessionId: worker, to: `session/${lead}`, kind: 'ask', text: '接口用 v2 吗？', deadline_minutes: 5 })
        expect(sent.status).toBe(200)
        expect(String(sent.body.thread)).toMatch(/^t/)
        expect(sent.body.delivered).toEqual([lead])
        expect(String(sent.body.message)).toContain(`group/${task.id}`)
    })
})
