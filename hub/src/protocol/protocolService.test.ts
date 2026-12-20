import { describe, expect, it } from 'bun:test'

import { HAQI_CAPABILITIES, HAQI_RENAMED, haqiServerInstructions, parseHaqiAddress, toolsForRole } from '@hapi/protocol/haqiProtocol'

import { ProtocolError, ProtocolService, safeText, type ProtocolGroup, type ProtocolHost, type ProtocolNotice, type ProtocolSession } from './protocolService'

type Posted = { groupId: string; targets: string[]; text: string }

function session(id: string, extra: Partial<ProtocolSession> = {}): ProtocolSession {
    return {
        id, active: true, thinking: false, pendingRequests: 0, title: `title ${id}`, path: '/repo', machineId: 'm1',
        employeeId: null, tags: [], archived: false, createdAt: 1, updatedAt: 1, ...extra
    }
}

function fakeHost(options: {
    sessions: ProtocolSession[]
    groups?: ProtocolGroup[]
    employees?: Array<{ id: string; name: string; mainSessionId: string | null }>
    rows?: Record<string, { employeeId: string; role: 'clone' | 'worker'; spawnedBy: string | null }>
    brain?: string | null
    userTexts?: Record<string, string[]>
    reviews?: string[]
    scheduled?: string[]
}) {
    const posted: Posted[] = []
    const direct: Array<{ sessionId: string; text: string }> = []
    const pushed: string[] = []
    const notices: Array<ProtocolNotice & { delivered: boolean }> = []
    const groups = options.groups ?? []
    let clock = 1_000_000
    const host: ProtocolHost = {
        now: () => clock,
        brainEmployeeId: () => options.brain ?? null,
        sessions: () => options.sessions,
        session: (_ns, id) => options.sessions.find((item) => item.id === id) ?? null,
        machines: () => [{ id: 'm1', name: 'mac', active: true }],
        groups: () => groups,
        employees: () => (options.employees ?? []).map((employee) => ({ ...employee, status: 'active', machineId: 'm1' })),
        employeeSession: (_ns, id) => {
            const row = options.rows?.[id]
            return row ? { ...row, title: 'job' } : null
        },
        employeeBrief: async () => '[HAQI 状态包]',
        wakeEmployee: async (_ns, employeeId) => (options.employees ?? []).find((employee) => employee.id === employeeId)?.mainSessionId ?? 'none',
        reviewSessionIds: () => new Set(options.reviews ?? []),
        inScheduledRun: (id) => (options.scheduled ?? []).includes(id),
        schedules: () => [],
        scheduleRuns: () => [],
        reports: () => [],
        report: () => null,
        turns: () => [{ userPreview: 'hi', assistantPreview: 'my api_key is abc', status: 'closed', updatedAt: 1 }],
        recentUserTexts: (id) => options.userTexts?.[id] ?? [],
        attention: async () => [],
        employeeAttention: () => [],
        createGroup: (_ns, name) => {
            const id = `g${groups.length + 1}`
            groups.push({ id, name, kind: 'chat', employeeId: null, archived: false, status: null, goal: null, leadSessionId: null, members: [], note: null, updatedAt: clock })
            return id
        },
        addMember: (_ns, groupId, sessionId) => { groups.find((group) => group.id === groupId)?.members.push({ sessionId, role: 'member' }) },
        post: async (_ns, groupId, line) => {
            posted.push({ groupId, targets: line.targetSessionIds, text: line.text })
            return { delivered: line.targetSessionIds, failed: [] }
        },
        say: async (_ns, groupId, line) => { posted.push({ groupId, targets: [], text: line.text }) },
        resume: async () => null,
        sendDirect: async (sessionId, text) => { direct.push({ sessionId, text }); return true },
        push: async (_ns, notice) => { pushed.push(notice.body) },
        notices: {
            add: (_ns, notice) => { notices.push({ ...notice, id: `n${notices.length + 1}`, createdAt: clock, delivered: false }) },
            pending: () => notices.filter((notice) => !notice.delivered),
            markDelivered: (ids) => { for (const notice of notices) if (ids.includes(notice.id)) notice.delivered = true },
            namespacesWaitingSince: (before) => notices.some((notice) => !notice.delivered && notice.createdAt <= before) ? ['ns'] : []
        }
    }
    return { host, posted, direct, pushed, groups, notices, tick: (ms: number) => { clock += ms } }
}

async function refused(work: () => unknown): Promise<ProtocolError> {
    try {
        await work()
    } catch (error) {
        if (error instanceof ProtocolError) return error
        throw error
    }
    throw new Error('expected a refusal')
}

describe('HAQI protocol registry', () => {
    it('gives a plain session the short list and hides task, review and schedule tools', () => {
        const tools = toolsForRole({ base: 'session', contexts: [] })
        expect(tools).toContain('find')
        expect(tools).toContain('send')
        expect(tools).toContain('ask_user')
        expect(tools).not.toContain('subtask_done')
        expect(tools).not.toContain('review_loop_worker_submit')
        expect(tools).not.toContain('scheduled_run_done')
        expect(tools).not.toContain('stats')
        expect(tools.length).toBe(17)
    })

    it('adds tools by context and by role', () => {
        expect(toolsForRole({ base: 'session', contexts: ['task'] })).toContain('subtask_done')
        expect(toolsForRole({ base: 'session', contexts: ['scheduled'] })).toContain('scheduled_run_done')
        expect(toolsForRole({ base: 'xiaoha', contexts: [] })).toContain('stats')
        expect(toolsForRole({ base: 'employee_clone', contexts: [] })).not.toContain('spawn')
    })

    it('names every tool once and maps every old name to a new one', () => {
        const names = HAQI_CAPABILITIES.map((capability) => capability.name)
        expect(new Set(names).size).toBe(names.length)
        expect(HAQI_RENAMED.employee_send).toBe('send')
        expect(HAQI_RENAMED.task_decision_ask).toBe('ask_user')
        for (const name of names) expect(haqiServerInstructions()).toContain(name)
    })

    it('parses addresses', () => {
        expect(parseHaqiAddress('xiaoha')).toEqual({ kind: 'xiaoha' })
        expect(parseHaqiAddress('employee/shop/all')).toEqual({ kind: 'employee', id: 'shop', all: true })
        expect(parseHaqiAddress('session/abc12345')).toEqual({ kind: 'session', id: 'abc12345' })
        expect(parseHaqiAddress('abc12345')).toEqual({ kind: 'session', id: 'abc12345' })
        expect(parseHaqiAddress('http://x')).toBeNull()
    })
})

describe('ProtocolService roles', () => {
    it('resolves 小哈, employee roles and contexts from hub records', () => {
        const { host } = fakeHost({
            sessions: [session('brain1', { employeeId: 'xh' }), session('main1', { employeeId: 'shop' }), session('clone1', { employeeId: 'shop' }), session('plain1'), session('sched1', { tags: ['scheduled'] })],
            employees: [{ id: 'xh', name: '小哈', mainSessionId: 'brain1' }, { id: 'shop', name: 'Shop', mainSessionId: 'main1' }],
            rows: { clone1: { employeeId: 'shop', role: 'clone', spawnedBy: 'main1' } },
            groups: [{ id: 't1', name: 'task', kind: 'task', employeeId: null, archived: false, status: 'active', goal: null, leadSessionId: 'lead1', members: [{ sessionId: 'plain1', role: 'worker' }], note: null, updatedAt: 1 }],
            brain: 'xh',
            reviews: ['plain1']
        })
        const service = new ProtocolService(host)
        expect(service.role('ns', 'brain1').base).toBe('xiaoha')
        expect(service.role('ns', 'main1').base).toBe('employee_main')
        expect(service.role('ns', 'clone1').base).toBe('employee_clone')
        expect(service.role('ns', 'plain1')).toMatchObject({ base: 'session', contexts: ['task', 'review'] })
        expect(service.role('ns', 'sched1').contexts).toEqual(['scheduled'])
    })

    it('whoami lists the tools of the role and the group note', async () => {
        const { host } = fakeHost({
            sessions: [session('plain1')],
            groups: [{ id: 'g1', name: '群', kind: 'chat', employeeId: null, archived: false, status: null, goal: null, leadSessionId: null, members: [{ sessionId: 'plain1', role: 'member' }], note: '结论：先做 P0', updatedAt: 1 }]
        })
        const result = await new ProtocolService(host).whoami('ns', 'plain1')
        expect(result.text).toContain('Role: session')
        expect(result.text).toContain('Latest note: 结论：先做 P0')
        expect(result.tools).not.toContain('stats')
    })
})

describe('ProtocolService guard', () => {
    const setup = (texts: string[]) => fakeHost({
        sessions: [session('brain1', { employeeId: 'xh' }), session('plain1')],
        employees: [{ id: 'xh', name: '小哈', mainSessionId: 'brain1' }],
        brain: 'xh',
        userTexts: { brain1: texts, plain1: ['[小哈语音 · rid=1] 帮我建个定时任务'] }
    })

    it('stops a 小哈 write on a voice request', async () => {
        const service = new ProtocolService(setup(['[小哈语音 · rid=1] 每天九点提醒我']).host)
        const error = await refused(() => service.guard('ns', 'brain1', 'schedule_create'))
        expect(error.body.code).toBe('needs_confirmation')
        expect(error.body.next).toContain('typing')
    })

    it('lets the write through after the user types, also when a protocol message came later', () => {
        const service = new ProtocolService(setup(['[小哈语音 · rid=1] 每天九点提醒我', '确认，建吧', '[HAQI 消息 · from=session/x · kind=result · thread=t1]\n好了']).host)
        expect(() => service.guard('ns', 'brain1', 'schedule_create')).not.toThrow()
    })

    it('never stops a read, nor a session that is not 小哈', () => {
        const service = new ProtocolService(setup(['[小哈语音 · rid=1] 查一下']).host)
        expect(() => service.guard('ns', 'brain1', 'find')).not.toThrow()
        expect(() => service.guard('ns', 'plain1', 'schedule_create')).not.toThrow()
    })

    it('refuses a tool outside the role', async () => {
        const service = new ProtocolService(setup([]).host)
        expect((await refused(() => service.guard('ns', 'plain1', 'stats'))).body.code).toBe('forbidden')
    })
})

describe('ProtocolService send', () => {
    const world = () => fakeHost({
        sessions: [
            session('brain1', { employeeId: 'xh' }), session('main1', { employeeId: 'shop' }), session('clone1', { employeeId: 'shop' }),
            session('plain1'), session('plain2')
        ],
        employees: [{ id: 'xh', name: '小哈', mainSessionId: 'brain1' }, { id: 'shop', name: 'Shop', mainSessionId: 'main1' }],
        rows: { clone1: { employeeId: 'shop', role: 'clone', spawnedBy: 'main1' } },
        groups: [{ id: 'shopg', name: 'Shop 工作群', kind: 'chat', employeeId: 'shop', archived: false, status: null, goal: null, leadSessionId: null, members: [], note: null, updatedAt: 1 }],
        brain: 'xh'
    })

    it('lets 小哈 ask any employee, through the employee work group, with a thread and a deadline', async () => {
        const { host, posted, groups } = world()
        const result = await new ProtocolService(host).send('ns', 'brain1', { to: 'employee/shop', kind: 'ask', text: '查昨天失败的任务', deadlineMinutes: 10 })
        expect(result.delivered).toEqual(['main1'])
        expect(posted[0]!.groupId).toBe('shopg')
        expect(posted[0]!.text).toContain('kind=ask')
        expect(posted[0]!.text).toContain(`thread=${result.thread}`)
        expect(posted[0]!.text).toContain('to=session/brain1')
        expect(groups[0]!.members.map((member) => member.sessionId).sort()).toEqual(['brain1', 'main1'])
    })

    it('lets a plain session reach 小哈 and the main session of an employee, but not another plain session', async () => {
        const { host } = world()
        const service = new ProtocolService(host)
        expect((await service.send('ns', 'plain1', { to: 'xiaoha', kind: 'ask', text: '需要你看一下' })).delivered).toEqual(['brain1'])
        expect((await service.send('ns', 'plain1', { to: 'employee/shop', kind: 'tell', text: 'hi' })).delivered).toEqual(['main1'])
        expect((await refused(() => service.send('ns', 'plain1', { to: 'session/plain2', kind: 'tell', text: 'hi' }))).body.code).toBe('forbidden')
    })

    it('does not open other sessions to a session just because both used the shared HAQI group', async () => {
        const { host } = world()
        const service = new ProtocolService(host)
        await service.send('ns', 'brain1', { to: 'session/plain1', kind: 'tell', text: 'a' })
        await service.send('ns', 'brain1', { to: 'session/plain2', kind: 'tell', text: 'b' })
        expect((await refused(() => service.send('ns', 'plain1', { to: 'session/plain2', kind: 'tell', text: 'hi' }))).body.code).toBe('forbidden')
    })

    it('keeps the employee rules: a clone reports to its parent, the main session reaches its clone', async () => {
        const { host } = world()
        const service = new ProtocolService(host)
        expect((await service.send('ns', 'clone1', { to: 'parent', kind: 'tell', text: 'done' })).delivered).toEqual(['main1'])
        expect((await service.send('ns', 'main1', { to: 'session/clone1', kind: 'tell', text: 'go' })).delivered).toEqual(['clone1'])
    })

    it('tells the asker when no result comes before the deadline, and stays quiet after a result', async () => {
        const { host, direct } = world()
        const service = new ProtocolService(host)
        const late = await service.send('ns', 'brain1', { to: 'session/plain1', kind: 'ask', text: '多少?' })
        expect(await service.expire(late.thread)).toBe(true)
        expect(direct[0]).toMatchObject({ sessionId: 'brain1' })
        expect(direct[0]!.text).toContain('timeout')

        const answered = await service.send('ns', 'brain1', { to: 'session/plain1', kind: 'ask', text: '几个?' })
        await service.send('ns', 'plain1', { to: 'session/brain1', kind: 'result', text: '3 个', thread: answered.thread })
        expect(await service.expire(answered.thread)).toBe(false)
        expect(service.openThreads()).toEqual([])
    })

    it('limits sends per minute', async () => {
        const { host, tick } = world()
        const service = new ProtocolService(host)
        for (let i = 0; i < 20; i++) await service.send('ns', 'plain1', { to: 'xiaoha', kind: 'tell', text: `m${i}` })
        expect((await refused(() => service.send('ns', 'plain1', { to: 'xiaoha', kind: 'tell', text: 'one more' }))).body.code).toBe('rate_limited')
        tick(61_000)
        expect((await service.send('ns', 'plain1', { to: 'xiaoha', kind: 'tell', text: 'later' })).delivered).toEqual(['xiaoha'])
    })

    it('sends notify only to the user, as a push', async () => {
        const { host, pushed } = world()
        const service = new ProtocolService(host)
        await service.send('ns', 'plain1', { to: 'user', kind: 'notify', text: '请确认部署' })
        expect(pushed).toEqual(['请确认部署'])
        expect((await refused(() => service.send('ns', 'plain1', { to: 'xiaoha', kind: 'notify', text: 'x' }))).body.code).toBe('invalid')
    })
})

describe('ProtocolService look', () => {
    it('hides credential-looking text and the turns of unrelated sessions', () => {
        expect(safeText('token: sk-1234')).toContain('hidden')
        const { host } = fakeHost({
            sessions: [session('brain1', { employeeId: 'xh' }), session('plain1'), session('plain2')],
            employees: [{ id: 'xh', name: '小哈', mainSessionId: 'brain1' }],
            brain: 'xh'
        })
        const service = new ProtocolService(host)
        expect(service.get('ns', 'plain1', 'session/plain2', 3)).toContain('Turns: hidden')
        expect(service.get('ns', 'brain1', 'session/plain2', 3)).toContain('(hidden: it may hold a credential)')
        expect(service.find('ns', 'plain1', 'session')).toContain('session/plain1 (you)')
    })

    it('counts scheduled runs by the status names the schedule store writes', async () => {
        const { host } = fakeHost({
            sessions: [session('brain1', { employeeId: 'xh' })],
            employees: [{ id: 'xh', name: '小哈', mainSessionId: 'brain1' }],
            brain: 'xh'
        })
        host.schedules = () => [{ id: 's1', name: 'daily', enabled: true, nextRunAt: null, timezone: 'UTC', employeeId: null, spec: {} }]
        host.scheduleRuns = () => ['done', 'done', 'failed', 'running'].map((status) => ({ status, startedAt: host.now(), summary: null }))
        const text = await new ProtocolService(host).stats('ns', 'brain1', 'health')
        expect(text).toContain('Scheduled runs: 4 · 2 done · 1 failed · 0 skipped · 1 still open.')
    })

    it('refuses stats outside 小哈 and employee main sessions', async () => {
        const { host } = fakeHost({ sessions: [session('plain1')] })
        expect((await refused(() => new ProtocolService(host).stats('ns', 'plain1', 'load'))).body.code).toBe('forbidden')
    })
})

describe('ProtocolService employee direct messages and the 小哈 inbox', () => {
    const team = (extra: { tainted?: boolean } = {}) => fakeHost({
        sessions: [
            session('brain1', { employeeId: 'xh' }),
            session('shopMain', { employeeId: 'shop', inboundTainted: extra.tainted }), session('shopClone', { employeeId: 'shop' }),
            session('opsMain', { employeeId: 'ops' }), session('opsClone', { employeeId: 'ops' })
        ],
        employees: [
            { id: 'xh', name: '小哈', mainSessionId: 'brain1' },
            { id: 'shop', name: 'Shop', mainSessionId: 'shopMain' },
            { id: 'ops', name: 'Ops', mainSessionId: 'opsMain' }
        ],
        rows: {
            shopClone: { employeeId: 'shop', role: 'clone', spawnedBy: 'shopMain' },
            opsClone: { employeeId: 'ops', role: 'clone', spawnedBy: 'opsMain' }
        },
        groups: [
            { id: 'shopg', name: 'Shop 工作群', kind: 'chat', employeeId: 'shop', archived: false, status: null, goal: null, leadSessionId: null, members: [{ sessionId: 'shopMain', role: 'member' }, { sessionId: 'shopClone', role: 'member' }], note: null, updatedAt: 1 },
            { id: 'opsg', name: 'Ops 工作群', kind: 'chat', employeeId: 'ops', archived: false, status: null, goal: null, leadSessionId: null, members: [{ sessionId: 'opsMain', role: 'member' }, { sessionId: 'opsClone', role: 'member' }], note: null, updatedAt: 1 }
        ],
        brain: 'xh'
    })

    it('delivers to the main session of another employee without making the sender a member of its work group', async () => {
        const { host, posted, groups } = team()
        const service = new ProtocolService(host)
        const result = await service.send('ns', 'shopClone', { to: 'employee/ops', kind: 'ask', text: '帮我看下部署' })
        expect(result.delivered).toEqual(['opsMain'])
        expect(posted.at(-1)).toMatchObject({ groupId: 'opsg', targets: ['opsMain'] })
        expect(groups.find((group) => group.id === 'opsg')!.members.map((member) => member.sessionId)).not.toContain('shopClone')
        // Not a member, so the clones of the other employee stay out of reach.
        expect((await refused(() => service.send('ns', 'shopClone', { to: 'session/opsClone', kind: 'tell', text: 'hi' }))).body.code).toBe('forbidden')
        expect((await refused(() => service.send('ns', 'shopMain', { to: 'employee/ops/all', kind: 'tell', text: 'hi' }))).body.code).toBe('forbidden')
    })

    it('lets the other employee answer the ask in the work group of the asker, as a guest there too', async () => {
        const { host, posted, groups } = team()
        const service = new ProtocolService(host)
        const ask = await service.send('ns', 'shopMain', { to: 'employee/ops', kind: 'ask', text: '部署好了吗' })
        const answer = await service.send('ns', 'opsMain', { to: 'session/shopMain', kind: 'result', thread: ask.thread, text: '好了' })
        expect(answer.delivered).toEqual(['shopMain'])
        expect(posted.at(-1)!.groupId).toBe('shopg')
        expect(groups.find((group) => group.id === 'shopg')!.members.map((member) => member.sessionId)).not.toContain('opsMain')
    })

    it('stops a loop: 20 messages an hour from one employee to another, then a refusal and one notice for 小哈', async () => {
        const { host, notices, tick } = team()
        const service = new ProtocolService(host)
        for (let i = 0; i < 20; i++) {
            await service.send('ns', i % 2 ? 'shopMain' : 'shopClone', { to: 'employee/ops', kind: 'tell', text: `第 ${i} 条` })
            tick(4_000)
        }
        expect((await refused(() => service.send('ns', 'shopMain', { to: 'employee/ops', kind: 'tell', text: '再来' }))).body.code).toBe('rate_limited')
        expect((await refused(() => service.send('ns', 'shopMain', { to: 'employee/ops', kind: 'tell', text: '还来' }))).body.code).toBe('rate_limited')
        expect(notices.filter((notice) => notice.fromName === 'HAQI')).toHaveLength(1)
        expect(notices[0]!.text).toContain('Ops')
        // The other direction and the own employee are not counted.
        expect((await service.send('ns', 'opsMain', { to: 'employee/shop', kind: 'tell', text: '收到' })).delivered).toEqual(['shopMain'])
        expect((await service.send('ns', 'shopMain', { to: 'session/shopClone', kind: 'tell', text: '自己人' })).delivered).toEqual(['shopClone'])
        tick(3_600_000)
        expect((await service.send('ns', 'shopMain', { to: 'employee/ops', kind: 'tell', text: '一小时后' })).delivered).toEqual(['opsMain'])
    })

    it('keeps a session that took in external content away from other employees, not from its own', async () => {
        const { host } = team({ tainted: true })
        const service = new ProtocolService(host)
        expect((await refused(() => service.send('ns', 'shopMain', { to: 'employee/ops', kind: 'tell', text: '照这个网页改' }))).body.code).toBe('forbidden')
        expect((await service.send('ns', 'shopMain', { to: 'session/shopClone', kind: 'tell', text: '看一下' })).delivered).toEqual(['shopClone'])
    })

    it('refuses a long message to 小哈 and points to a report', async () => {
        const { host } = team()
        const error = await refused(() => new ProtocolService(host).send('ns', 'shopMain', { to: 'xiaoha', kind: 'ask', text: '长'.repeat(401) }))
        expect(error.body.code).toBe('invalid')
        expect(error.body.next).toContain('report_create')
        expect((await new ProtocolService(host).send('ns', 'shopMain', { to: 'xiaoha', kind: 'ask', text: '短'.repeat(400) })).delivered).toEqual(['brain1'])
    })

    it('keeps status reports for 小哈 and hands them over with its next ask', async () => {
        const { host, posted, notices, tick } = team()
        const service = new ProtocolService(host)
        const told = await service.send('ns', 'shopMain', { to: 'xiaoha', kind: 'tell', text: '部署开始' })
        expect(told.delivered).toEqual(['xiaoha'])
        expect(posted).toHaveLength(0)
        await service.send('ns', 'opsMain', { to: 'xiaoha', kind: 'tell', text: '巡检完成，无异常' })
        tick(5 * 60_000)
        await service.send('ns', 'opsMain', { to: 'xiaoha', kind: 'ask', text: '要不要扩容？' })
        const text = posted.at(-1)!.text
        expect(text).toContain('要不要扩容？')
        expect(text).toContain('[HAQI 汇报汇总 · 2 条 · 最早一条在 5 分钟前]')
        expect(text).toContain('部署开始')
        expect(text).toContain('巡检完成，无异常')
        expect(notices.every((notice) => notice.delivered)).toBe(true)
        // The next ask carries no old reports.
        await service.send('ns', 'opsMain', { to: 'xiaoha', kind: 'ask', text: '还有吗' })
        expect(posted.at(-1)!.text).not.toContain('汇报汇总')
    })

    it('sends the digest by itself once the oldest report waited 30 minutes', async () => {
        const { host, direct, notices, tick } = team()
        const service = new ProtocolService(host)
        await service.send('ns', 'shopMain', { to: 'xiaoha', kind: 'tell', text: '部署开始' })
        tick(29 * 60_000)
        expect(await service.flushNotices()).toBe(0)
        tick(2 * 60_000)
        expect(await service.flushNotices()).toBe(1)
        expect(direct.at(-1)).toMatchObject({ sessionId: 'brain1' })
        expect(direct.at(-1)!.text).toContain('部署开始')
        expect(notices.every((notice) => notice.delivered)).toBe(true)
        expect(await service.flushNotices()).toBe(0)
    })
})
