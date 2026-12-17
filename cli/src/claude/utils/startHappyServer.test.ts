import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { HAQI_TOOL_NAMES } from '@hapi/protocol/haqiProtocol'

const hub = vi.hoisted(() => ({
    calls: [] as Array<{ path: string; body?: unknown }>,
    whoami: null as null | { tools: string[] } | Error,
    guard: null as null | Error
}))

vi.mock('@/api/hubHttp', async () => {
    class HubProtocolError extends Error {
        constructor(message: string, readonly code: string, readonly next: string, readonly status: number) { super(message) }
    }
    return {
        HubProtocolError,
        requestHubJson: async (path: string, init?: RequestInit) => {
            const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
            hub.calls.push({ path, body })
            if (path.startsWith('/api/protocol/whoami?brief=1')) {
                if (hub.whoami instanceof Error) throw hub.whoami
                return hub.whoami ?? {}
            }
            if (path === '/api/protocol/guard') {
                if (hub.guard) throw hub.guard
                return { ok: true }
            }
            if (path === '/api/schedules') return { schedule: { id: 's1', name: 'n', spec: { kind: 'manual' }, timezone: 'UTC', enabled: true } }
            if (path === '/api/protocol/send') return { thread: 't1', message: 'Delivered to session/abc.' }
            return {}
        }
    }
})

import { HubProtocolError } from '@/api/hubHttp'
import { startHappyServer } from './startHappyServer'

const fakeClient = {
    sessionId: 'sess-1',
    getCurrentSummaryText: () => null,
    sendClaudeSessionMessage: () => {}
}

async function connect() {
    const server = await startHappyServer(fakeClient as any)
    const client = new Client({ name: 'test', version: '1.0.0' }, { capabilities: {} })
    await client.connect(new StreamableHTTPClientTransport(new URL(server.url)))
    return { server, client }
}

describe('HAQI MCP server', () => {
    const open: Array<{ stop: () => void }> = []
    afterEach(() => {
        for (const server of open.splice(0)) server.stop()
        hub.calls.length = 0
        hub.whoami = null
        hub.guard = null
    })

    it('registers every registry tool and sends the instructions on connect', async () => {
        hub.whoami = new Error('hub down')
        const { server, client } = await connect()
        open.push(server)
        expect(client.getInstructions()).toContain('Do not read the HAQI source code')
        const { tools } = await client.listTools()
        expect(tools.map((tool) => tool.name).sort()).toEqual([...HAQI_TOOL_NAMES].sort())
        expect(server.toolNames.sort()).toEqual([...HAQI_TOOL_NAMES].sort())
    })

    it('lists only the tools the hub gives this role', async () => {
        hub.whoami = { tools: ['whoami', 'find', 'send', 'report_create'] }
        const { server, client } = await connect()
        open.push(server)
        const { tools } = await client.listTools()
        expect(tools.map((tool) => tool.name).sort()).toEqual(['find', 'report_create', 'send', 'whoami'])
    })

    it('asks the hub before a confirm-level write and passes its refusal on with the next step', async () => {
        hub.guard = new HubProtocolError('schedule_create changes HAQI data, and this request came by voice.', 'needs_confirmation', 'Ask the user to confirm by typing.', 409)
        const { server, client } = await connect()
        open.push(server)
        const result = await client.callTool({ name: 'schedule_create', arguments: { name: 'daily' } }) as { isError: boolean; content: Array<{ text: string }> }
        expect(result.isError).toBe(true)
        expect(result.content[0]!.text).toContain('Code: needs_confirmation')
        expect(result.content[0]!.text).toContain('Next: Ask the user to confirm by typing.')
        expect(hub.calls.some((call) => call.path === '/api/schedules')).toBe(false)
    })

    it('sends with the session id of this session', async () => {
        const { server, client } = await connect()
        open.push(server)
        const result = await client.callTool({ name: 'send', arguments: { to: 'xiaoha', text: 'hi' } }) as { content: Array<{ text: string }> }
        expect(result.content[0]!.text).toContain('thread=t1')
        expect(hub.calls.find((call) => call.path === '/api/protocol/send')?.body).toMatchObject({ sessionId: 'sess-1', to: 'xiaoha', kind: 'tell' })
    })
})
