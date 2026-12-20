import { describe, expect, it } from 'bun:test'
import { Store } from '../store'
import { UNCLOSED_AFTER_MS, computeAttention, countAttention } from './employeeAttention'

const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

function world() {
    const store = new Store(':memory:')
    const employee = store.employees.insert({
        namespace: 'default', name: 'Ops', emoji: null, status: 'active', homePath: 'HAQI/员工/Ops', machineId: 'm1', directory: '/repo',
        agent: 'claude', model: null, permissionMode: null, accountGroup: null, timezone: 'UTC', dailyResetHour: 4, compactThreshold: 0.75, webhookSlug: null
    })
    const main = store.sessions.getOrCreateSession('main-tag', { path: '/repo', host: 'h', employeeId: employee.id }, null, 'default')
    store.employees.update(employee.id, 'default', { mainSessionId: main.id })
    const clone = store.sessions.getOrCreateSession('clone-tag', { path: '/repo', host: 'h', employeeId: employee.id }, null, 'default')
    store.employees.insertSession({ sessionId: clone.id, namespace: 'default', employeeId: employee.id, role: 'clone', title: 'c', task: 't', spawnedBy: main.id, key: null })
    const say = (sessionId: string, text: string) => store.messages.addMessage(sessionId, { role: 'user', content: { type: 'text', text } })
    const report = (sessionId: string, title: string, markdown = '结论') => {
        const created = store.reports.createReport({ namespace: 'default', sessionId, title, markdown })
        store.reports.createShare({ reportId: created.id, namespace: 'default' })
        return created
    }
    const items = (now = Date.now() + UNCLOSED_AFTER_MS + 1000, busy = false) =>
        computeAttention(store, 'default', store.employees.get(employee.id, 'default')!, () => ({ active: true, busy }), now)
    return { store, employee, main, clone, say, report, items }
}

describe('employee attention', () => {
    it('lists unread reports of the main session, not of its clones, with a share link', async () => {
        const w = world()
        w.report(w.main.id, '首页方案')
        w.report(w.clone.id, '分身的内部报告')
        const list = w.items()
        expect(list).toHaveLength(1)
        expect(list[0]).toMatchObject({ kind: 'unread', title: '首页方案' })
        expect(list[0]!.shareUrl).toMatch(/^\/share\/r\//)
        w.store.attention.markRead(list[0]!.reportId!, 'default')
        expect(w.items()).toHaveLength(0)
    })

    it('keeps a report with a decide block as 待你拍板 until the user answers on the report page or in the chat', async () => {
        const w = world()
        const created = w.report(w.main.id, '要不要上线', '两个 PR 都绿了\n\n```decide\n上线吗？\n- 上线\n- 再等等\n```')
        w.store.attention.markRead(created.id, 'default')
        expect(w.items().map((item) => item.kind)).toEqual(['decide'])
        w.store.attention.markAnswered(created.id, 'default')
        expect(w.items()).toHaveLength(0)

        const second = world()
        second.report(second.main.id, '选哪个方案', '```decide\n选哪个？\n- A\n- B\n```')
        await tick()
        second.say(second.main.id, '[HAQI 消息 · from=session/x · kind=tell] 分身做完了')
        expect(second.items().map((item) => item.kind)).toEqual(['decide'])
        await tick()
        second.say(second.main.id, 'A') // a short answer in the chat counts
        expect(second.items()).toHaveLength(0)

        // Answered from the report page while the report's session was offline: the choice lands in another main session.
        const third = world()
        const old = third.store.sessions.getOrCreateSession('old-main', { path: '/repo', host: 'h', employeeId: third.employee.id }, null, 'default')
        third.report(old.id, '用哪个域名', '```decide\n用哪个？\n- a.com\n- b.com\n```')
        await tick()
        third.say(third.main.id, '用户在报告「用哪个域名」的页面上写了批注和选择，请逐条处理：\n\n选 a.com')
        expect(third.items().map((item) => item.kind)).toEqual(['unclosed']) // the choice is a new ask to the live main session
    })

    it('marks asks without a later report as one 没收尾 item per session once it has been idle, skipping acks, commands and HAQI prompts', () => {
        const w = world()
        w.say(w.main.id, '把昨天的部署结果总结一下')
        w.say(w.main.id, '再顺便看看监控有没有报警')
        w.say(w.main.id, '再顺便看看监控有没有报警') // a resend
        w.say(w.main.id, '好的')
        w.say(w.main.id, '[HAQI 消息 · from=session/x · kind=tell] 分身做完了')
        w.say(w.main.id, '[HAQI_TASK_WORK] 任务 123：开始干活')
        w.say(w.main.id, '/compact 保留当前目标和待办')
        w.say(w.main.id, '<local-command-stdout>Compacted</local-command-stdout>')
        w.say(w.main.id, '上下文快满了。用 log 工具把当前目标记进运行日志。')
        w.say(w.main.id, '这次运行以数字员工「Ops」的身份进行。')
        expect(w.items(Date.now() + 1000)).toHaveLength(0) // not idle long enough yet
        const list = w.items()
        expect(list.map((item) => [item.kind, item.title, item.count])).toEqual([['unclosed', '再顺便看看监控有没有报警', 2]])
        expect(countAttention(list)).toEqual({ decide: 0, unread: 0, unclosed: 1 })
        expect(w.items(undefined, true)).toHaveLength(0) // a busy session is still on it
    })

    it('closes the asks before a report of the same session; 不用报告 closes the asks up to that message', async () => {
        const w = world()
        w.say(w.main.id, '先查一下首页的报错')
        await tick()
        w.report(w.main.id, '首页报错查完了')
        await tick()
        const later = w.say(w.main.id, '再看看下单页有没有同样的问题')
        const list = w.items()
        expect(countAttention(list)).toEqual({ decide: 0, unread: 1, unclosed: 1 })
        expect(list.find((item) => item.kind === 'unclosed')!.messageId).toBe(later.id)
        w.store.attention.dismiss(later.id, 'default', w.main.id, later.createdAt)
        expect(countAttention(w.items())).toEqual({ decide: 0, unread: 1, unclosed: 0 })
        await tick()
        w.say(w.main.id, '那支付页呢，也看一下吧')
        expect(countAttention(w.items())).toEqual({ decide: 0, unread: 1, unclosed: 1 })
    })
})
