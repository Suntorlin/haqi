import { afterEach, describe, expect, it } from 'bun:test'
import type { SyncEvent } from '@hapi/protocol/types'
import type { Server } from 'socket.io'
import { Store } from '../store'
import { RpcRegistry } from '../socket/rpcRegistry'
import { SSEManager } from '../sse/sseManager'
import { VisibilityTracker } from '../visibility/visibilityTracker'
import { SyncEngine, isDispatchOnlyMain } from './syncEngine'

type Harness = { store: Store; engine: SyncEngine; sseManager: SSEManager }

const harnesses: Harness[] = []

afterEach(() => {
    for (const harness of harnesses.splice(0)) {
        harness.engine.stop()
        harness.sseManager.stop()
    }
})

function createHarness(): Harness {
    const store = new Store(':memory:')
    const sseManager = new SSEManager(0, new VisibilityTracker())
    const engine = new SyncEngine(store, {} as Server, new RpcRegistry(), sseManager)
    const harness = { store, engine, sseManager }
    harnesses.push(harness)
    return harness
}

function emit(engine: SyncEngine, sessionId: string, seq: number, content: unknown): void {
    const event: Extract<SyncEvent, { type: 'message-received' }> = {
        type: 'message-received',
        sessionId,
        message: { id: `msg-${seq}`, seq, localId: null, content, createdAt: Date.now() }
    }
    engine.handleRealtimeEvent(event)
}

describe('SyncEngine merged group turn', () => {
    it('runs and completes every group task of a turn that the queue merged', () => {
        const { store, engine } = createHarness()
        const main = store.sessions.getOrCreateSession('main-session', { path: '/repo', host: 'dev', flavor: 'claude' }, null, 'default')
        const clone = store.sessions.getOrCreateSession('clone-session', { path: '/repo', host: 'dev', flavor: 'claude' }, null, 'default')
        const group = engine.createGroup({ namespace: 'default', name: 'Work Group', sessionMemberIds: [main.id, clone.id] })
        const tasks = ['result A', 'result B', 'result C'].map((command, index) => store.groups.addGroupTask({
            groupId: group.group.id, namespace: 'default', traceId: `trace-${index}`, source: 'employee-send',
            targetSessionId: main.id, command, status: 'enqueued'
        }))
        const status = () => tasks.map((task) => store.groups.getGroupTaskByNamespace(group.group.id, task.id, 'default')?.status)

        emit(engine, main.id, 1, {
            role: 'user',
            content: { type: 'text', text: '[HAQI 合并消息] ...' },
            meta: {
                routeContext: {
                    groupId: group.group.id, taskId: tasks[2].id, traceId: 'trace-2', source: 'employee-send',
                    targetSessionIds: [main.id], mergedTaskIds: tasks.map((task) => task.id)
                }
            }
        })
        expect(status()).toEqual(['running', 'running', 'running'])

        emit(engine, main.id, 2, {
            role: 'agent',
            content: { type: 'output', data: { type: 'assistant', message: { content: '三件事都好了。' } } },
            meta: {}
        })
        emit(engine, main.id, 3, { role: 'agent', content: { type: 'event', data: { type: 'ready' } }, meta: {} })
        expect(status()).toEqual(['completed', 'completed', 'completed'])
    })

    it('keeps a single-task route as before', () => {
        const { store, engine } = createHarness()
        const main = store.sessions.getOrCreateSession('main-one', { path: '/repo', host: 'dev', flavor: 'claude' }, null, 'default')
        const group = engine.createGroup({ namespace: 'default', name: 'Work Group', sessionMemberIds: [main.id] })
        const task = store.groups.addGroupTask({
            groupId: group.group.id, namespace: 'default', traceId: 'trace-1', source: 'employee-send',
            targetSessionId: main.id, command: 'result A', status: 'enqueued'
        })
        emit(engine, main.id, 1, {
            role: 'user',
            content: { type: 'text', text: 'result A' },
            meta: { routeContext: { groupId: group.group.id, taskId: task.id, traceId: 'trace-1', source: 'employee-send' } }
        })
        emit(engine, main.id, 2, { role: 'agent', content: { type: 'event', data: { type: 'ready' } }, meta: {} })
        expect(store.groups.getGroupTaskByNamespace(group.group.id, task.id, 'default')?.status).toBe('completed')
    })
})

describe('isDispatchOnlyMain', () => {
    it('marks the main session of an employee, not the 小哈 brain, a clone or a worker', () => {
        const saved = process.env.HAQI_VOICE_BRAIN_EMPLOYEE
        process.env.HAQI_VOICE_BRAIN_EMPLOYEE = 'brain'
        try {
            expect(isDispatchOnlyMain('emp-1', 'main')).toBe(true)
            expect(isDispatchOnlyMain('brain', 'main')).toBe(false)
            expect(isDispatchOnlyMain('emp-1', 'clone')).toBe(false)
            expect(isDispatchOnlyMain('emp-1', 'worker')).toBe(false)
            expect(isDispatchOnlyMain('emp-1', undefined)).toBe(false)
        } finally {
            if (saved === undefined) delete process.env.HAQI_VOICE_BRAIN_EMPLOYEE
            else process.env.HAQI_VOICE_BRAIN_EMPLOYEE = saved
        }
    })
})
