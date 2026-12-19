import { afterEach, describe, expect, it } from 'bun:test'
import type { SyncEvent } from '@hapi/protocol/types'
import type { Server } from 'socket.io'
import { Store } from '../store'
import { RpcRegistry } from '../socket/rpcRegistry'
import { SSEManager } from '../sse/sseManager'
import { VisibilityTracker } from '../visibility/visibilityTracker'
import { SyncEngine } from './syncEngine'

type Harness = { store: Store; engine: SyncEngine; sseManager: SSEManager }
const harnesses: Harness[] = []

afterEach(() => {
    for (const harness of harnesses.splice(0)) {
        harness.engine.stop()
        harness.sseManager.stop()
    }
})

function setup(flavor: 'claude' | 'gemini') {
    const store = new Store(':memory:')
    const sseManager = new SSEManager(0, new VisibilityTracker())
    const engine = new SyncEngine(store, {} as Server, new RpcRegistry(), sseManager)
    harnesses.push({ store, engine, sseManager })
    const main = store.sessions.getOrCreateSession(`main-${flavor}`, { path: '/repo', host: 'dev', flavor }, null, 'default')
    const group = engine.createGroup({ namespace: 'default', name: 'Work Group', sessionMemberIds: [main.id] })
    const internals = engine as unknown as {
        enqueueClaudeMessage: () => Promise<{ success: boolean }>
        enqueueCodexMessage: () => Promise<{ success: boolean }>
        dispatchGroupTask: (payload: Record<string, string>) => Promise<void>
    }
    internals.enqueueClaudeMessage = async () => ({ success: true })
    internals.enqueueCodexMessage = async () => ({ success: true })
    const task = (command: string) => store.groups.addGroupTask({
        groupId: group.group.id, namespace: 'default', traceId: `trace-${command}`, source: 'employee-send',
        targetSessionId: main.id, command, status: 'enqueued'
    })
    let seq = 0
    const emit = (content: unknown) => {
        seq += 1
        const event: Extract<SyncEvent, { type: 'message-received' }> = {
            type: 'message-received', sessionId: main.id,
            message: { id: `msg-${seq}`, seq, localId: null, content, createdAt: Date.now() }
        }
        engine.handleRealtimeEvent(event)
    }
    const route = (taskId: string) => ({ groupId: group.group.id, taskId, traceId: `trace-${taskId}`, source: 'employee-send', targetSessionIds: [main.id] })
    const status = (taskId: string) => store.groups.getGroupTaskByNamespace(group.group.id, taskId, 'default')?.status
    const say = (text: string) => emit({ role: 'agent', content: { type: 'output', data: { type: 'assistant', message: { content: text } } }, meta: {} })
    const ready = () => emit({ role: 'agent', content: { type: 'event', data: { type: 'ready' } }, meta: {} })
    const dispatch = (taskId: string, command: string) => internals.dispatchGroupTask({
        groupId: group.group.id, namespace: 'default', taskId, traceId: `trace-${taskId}`, source: 'employee-send', targetSessionId: main.id, command
    })
    const busy = () => engine.handleSessionAlive({ sid: main.id, time: Date.now(), thinking: true })
    const idle = () => engine.handleSessionAlive({ sid: main.id, time: Date.now(), thinking: false })
    const mirrored = () => engine.getGroupMessagesPage(group.group.id, 'default', { limit: 200, beforeSeq: null }).messages
        .map((message) => JSON.stringify(message))
    return { task, emit, route, status, say, ready, dispatch, busy, idle, mirrored }
}

describe('a group message queued while the session is busy', () => {
    it('claude: the running turn keeps its own task, the queued one waits for its turn', async () => {
        const t = setup('claude')
        const a = t.task('job A')
        const b = t.task('job B')
        t.busy()
        t.emit({ role: 'user', content: { type: 'text', text: 'job A' }, meta: { routeContext: t.route(a.id) } })
        t.say('working on A')

        await t.dispatch(b.id, 'job B')
        t.say('A is done')
        t.ready()
        expect(t.status(a.id)).toBe('completed')
        expect(t.status(b.id)).not.toBe('completed')
        expect(t.status(b.id)).not.toBe('running')

        // The queue hands over job B: the CLI echoes it with its route.
        t.emit({ role: 'user', content: { type: 'text', text: 'job B' }, meta: { routeContext: t.route(b.id) } })
        expect(t.status(b.id)).toBe('running')
        t.say('B is done')
        t.ready()
        expect(t.status(b.id)).toBe('completed')
    })

    it('claude: a turn of the user does not take a queued task', async () => {
        const t = setup('claude')
        const b = t.task('job B')
        t.busy()
        t.emit({ role: 'user', content: { type: 'text', text: 'a question of the user' }, meta: {} })
        await t.dispatch(b.id, 'job B')
        t.say('answer to the user')
        t.ready()
        expect(t.status(b.id)).not.toBe('completed')
        expect(t.mirrored().some((line) => line.includes('answer to the user'))).toBe(false)
    })

    it('older gemini that echoes no route: the echo takes the oldest queued task', async () => {
        const t = setup('gemini')
        const a = t.task('job A')
        const b = t.task('job B')
        const c = t.task('job C')
        t.idle()
        await t.dispatch(a.id, 'job A')
        t.busy()
        t.emit({ role: 'user', content: { type: 'text', text: 'job A' }, meta: {} })
        await t.dispatch(b.id, 'job B')
        await t.dispatch(c.id, 'job C')
        t.ready()
        expect(t.status(a.id)).toBe('completed')
        expect(t.status(b.id)).not.toBe('completed')

        t.emit({ role: 'user', content: { type: 'text', text: 'job B' }, meta: {} })
        t.say('B is done')
        t.ready()
        expect(t.status(b.id)).toBe('completed')
        expect(t.status(c.id)).not.toBe('completed')

        t.emit({ role: 'user', content: { type: 'text', text: 'job C' }, meta: {} })
        t.ready()
        expect(t.status(c.id)).toBe('completed')
    })

    it('gemini that echoes routes: a message of the user does not take a queued task', async () => {
        const t = setup('gemini')
        const a = t.task('job A')
        const b = t.task('job B')
        t.busy()
        t.emit({ role: 'user', content: { type: 'text', text: 'job A' }, meta: { routeContext: t.route(a.id) } })
        await t.dispatch(b.id, 'job B')
        t.ready()
        expect(t.status(a.id)).toBe('completed')

        t.emit({ role: 'user', content: { type: 'text', text: 'a question of the user' }, meta: {} })
        t.say('answer to the user')
        t.ready()
        expect(t.status(b.id)).not.toBe('completed')

        t.emit({ role: 'user', content: { type: 'text', text: 'job B' }, meta: { routeContext: t.route(b.id) } })
        t.ready()
        expect(t.status(b.id)).toBe('completed')
    })

    it('claude: an idle session still starts the route at once', async () => {
        const t = setup('claude')
        const b = t.task('job B')
        t.idle()
        await t.dispatch(b.id, 'job B')
        t.say('B is done')
        t.ready()
        expect(t.status(b.id)).toBe('completed')
    })
})
