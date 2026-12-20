import { describe, expect, it } from 'bun:test'
import { Store } from '../store'
import { RECORDER_SYSTEM, parseRecorderReply, pendingTurns, recordEmployee } from './employeeRecorder'
import { computeLedger, countLedger } from './employeeLedger'
import { EmployeeService } from './employeeService'

const userLine = (text: string) => ({ role: 'user', content: { type: 'text', text } })
const reply = (text: string) => ({ role: 'agent', content: { type: 'output', data: { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } } } })
const tick = () => new Promise((resolve) => setTimeout(resolve, 5))
const LATER = () => Date.now() + 10 * 60 * 1000

function world() {
    const store = new Store(':memory:')
    const employee = store.employees.insert({
        namespace: 'default', name: 'Ops', emoji: null, status: 'active', homePath: 'HAQI/员工/Ops', machineId: 'm1', directory: '/repo',
        agent: 'claude', model: null, permissionMode: null, accountGroup: null, timezone: 'UTC', dailyResetHour: 4, compactThreshold: 0.75, webhookSlug: null
    })
    const main = store.sessions.getOrCreateSession('main-tag', { path: '/repo', host: 'h', employeeId: employee.id }, null, 'default')
    store.employees.update(employee.id, 'default', { mainSessionId: main.id })
    const turn = async (ask: string, answer: string) => {
        const message = store.messages.addMessage(main.id, userLine(ask))
        store.messages.addMessage(main.id, reply(answer))
        await tick()
        return message
    }
    const emp = () => store.employees.get(employee.id, 'default')!
    return { store, employee, main, turn, emp }
}

describe('employee recorder', () => {
    it('reads only settled turns, the open newest one once the session is idle, and gives the model the user line and the final reply', async () => {
        const w = world()
        await w.turn('把博客上线方案写一下', '方案写好了：以实测为主线，结尾放免费 skill。')
        await w.turn('配图用哪种风格？', '我建议用前后对比图，等你定。')
        expect(pendingTurns(w.store, 'default', w.emp(), Date.now())).toHaveLength(0) // nothing settled yet
        const later = pendingTurns(w.store, 'default', w.emp(), LATER())
        expect(later.map((entry) => entry.turn.userPreview)).toEqual(['把博客上线方案写一下', '配图用哪种风格？'])
        expect(pendingTurns(w.store, 'default', w.emp(), LATER(), () => true)).toHaveLength(1) // busy: the open turn waits
    })

    it('files turns under existing and new things, sets progress, moves the cursor, and survives a bad reply', async () => {
        const w = world()
        await w.turn('把博客上线方案写一下', '方案写好了：以实测为主线。')
        await w.turn('今天天气不错', '是的。')
        let seen = ''
        const read = await recordEmployee(w.store, 'default', w.emp(), async (system, user) => {
            expect(system).toBe(RECORDER_SYSTEM)
            seen = user
            return '好的：{"turns":[{"n":1,"item":"new:上线博客方案","kind":"ask","note":"要博客上线方案"},{"n":2,"item":null,"kind":"progress","note":""}],"items":[{"item":"new:上线博客方案","progress":"方案已写好，等配图","done":false}]}'
        }, LATER())
        expect(read).toBe(2)
        expect(seen).toContain('用户：把博客上线方案写一下')
        expect(seen).toContain('员工最终回复：方案写好了：以实测为主线。')
        const [thing] = w.store.employeeItems.list('default', w.employee.id, 0)
        expect(thing).toMatchObject({ title: '上线博客方案', progress: '方案已写好，等配图', status: 'open' })
        expect(w.store.employeeItems.events([thing!.id]).get(thing!.id)!.map((event) => [event.kind, event.note, event.turnIndex])).toEqual([['ask', '要博客上线方案', 1]])
        // Read once: the next run has nothing new.
        expect(await recordEmployee(w.store, 'default', w.emp(), async () => { throw new Error('should not be called') }, LATER())).toBe(0)

        await w.turn('配图用前后对比', '好，按前后对比做。')
        await expect(recordEmployee(w.store, 'default', w.emp(), async () => 'no json here', LATER())).rejects.toThrow()
        expect(pendingTurns(w.store, 'default', w.emp(), LATER())).toHaveLength(1) // a failed run keeps the turn for next time
        await recordEmployee(w.store, 'default', w.emp(), async (_system, user) => {
            expect(user).toContain(`id=${thing!.id}「上线博客方案」`)
            return `{"turns":[{"n":1,"item":"${thing!.id}","kind":"decision","note":"选了前后对比图"}],"items":[{"item":"${thing!.id}","progress":"配图定为前后对比","done":false}]}`
        }, LATER())
        expect(w.store.employeeItems.events([thing!.id]).get(thing!.id)!.map((event) => event.kind)).toEqual(['ask', 'decision'])
        expect(w.store.employeeItems.get(thing!.id, 'default')!.progress).toBe('配图定为前后对比')
    })

    it('puts a report and an open ask under their thing in the ledger; what is not filed stays loose', async () => {
        const w = world()
        await w.turn('acme 发邮件方案给我', '方案在报告里。')
        const created = w.store.reports.createReport({ namespace: 'default', sessionId: w.main.id, title: '发邮件方案', markdown: '```decide\n用哪个？\n- Resend\n- SES\n```' })
        w.store.reports.createShare({ reportId: created.id, namespace: 'default' })
        const oldMain = w.store.sessions.getOrCreateSession('old-main', { path: '/repo', host: 'h', employeeId: w.employee.id }, null, 'default')
        w.store.reports.createReport({ namespace: 'default', sessionId: oldMain.id, title: '无关的旧报告', markdown: 'x' })
        await tick()
        const ask = await w.turn('另外把首页文案也改一下吧', '收到，我派给分身。')
        // The decide report came after turn 1 closed: put it inside turn 1 for the test.
        await recordEmployee(w.store, 'default', w.emp(), async () => JSON.stringify({
            turns: [{ n: 1, item: 'new:acme 发邮件', kind: 'ask', note: '要发邮件方案' }, { n: 2, item: 'new:首页文案', kind: 'ask', note: '改首页文案' }],
            items: [{ item: 'new:acme 发邮件', progress: '方案已出，等你选', done: false }]
        }), LATER())
        const mail = w.store.employeeItems.list('default', w.employee.id, 0).find((item) => item.title === 'acme 发邮件')!
        w.store.employeeItems.addEvent({ itemId: mail.id, namespace: 'default', sessionId: w.main.id, turnIndex: 99, userMessageId: null, kind: 'report', note: '发邮件方案', reportId: created.id, at: created.createdAt })

        const ledger = computeLedger(w.store, 'default', w.emp(), () => ({ active: true, busy: false }), Date.now() + 60 * 60 * 1000)
        const byTitle = new Map(ledger.things.map((thing) => [thing.title, thing]))
        expect(byTitle.get('acme 发邮件')!.decide?.title).toBe('发邮件方案')
        expect(byTitle.get('首页文案')!.unclosed?.messageId).toBe(ask.id)
        expect(ledger.things[0]!.title).toBe('acme 发邮件') // 待你拍板 first
        expect(ledger.loose.map((entry) => [entry.kind, entry.title])).toEqual([['unread', '无关的旧报告']])
        expect(countLedger(ledger)).toEqual({ decide: 1, unread: 1, unclosed: 1 })

        // A later decision on the same thing answers the decide report.
        w.store.employeeItems.addEvent({ itemId: mail.id, namespace: 'default', sessionId: w.main.id, turnIndex: 100, userMessageId: null, kind: 'decision', note: '选 Resend', reportId: null, at: created.createdAt + 1 })
        const after = computeLedger(w.store, 'default', w.emp(), () => ({ active: true, busy: false }), Date.now() + 60 * 60 * 1000)
        expect(after.things.find((thing) => thing.title === 'acme 发邮件')!.decide).toBeNull()
    })

    it('marking a thing done settles what it waited on, so it stays done; something newer opens it again', async () => {
        const w = world()
        await w.turn('acme 发邮件方案给我', '方案在报告里。')
        const created = w.store.reports.createReport({ namespace: 'default', sessionId: w.main.id, title: '发邮件方案', markdown: '```decide\n用哪个？\n- Resend\n- SES\n```' })
        const second = w.store.reports.createReport({ namespace: 'default', sessionId: w.main.id, title: '发邮件进展', markdown: '进展' })
        await recordEmployee(w.store, 'default', w.emp(), async () => JSON.stringify({
            turns: [{ n: 1, item: 'new:acme 发邮件', kind: 'ask', note: '要发邮件方案' }], items: []
        }), LATER())
        const mail = w.store.employeeItems.list('default', w.employee.id, 0)[0]!
        w.store.employeeItems.addEvent({ itemId: mail.id, namespace: 'default', sessionId: w.main.id, turnIndex: 98, userMessageId: null, kind: 'report', note: '方案', reportId: created.id, at: created.createdAt })
        w.store.employeeItems.addEvent({ itemId: mail.id, namespace: 'default', sessionId: w.main.id, turnIndex: 99, userMessageId: null, kind: 'report', note: '进展', reportId: second.id, at: second.createdAt })
        const later = Date.now() + 60 * 60 * 1000
        const service = new EmployeeService(w.store, { now: () => later, session: () => ({ active: true, busy: false, summaryText: null }) } as never)
        const state = () => service.employeeLedger('default', w.employee.id).things.find((thing) => thing.id === mail.id)!
        expect(state().decide?.title).toBe('发邮件方案')
        expect(state().unread).toHaveLength(1)

        service.updateThing('default', mail.id, { status: 'done' })
        expect(state()).toMatchObject({ status: 'done', decide: null, unclosed: null, unread: [] })

        await tick()
        w.store.reports.createReport({ namespace: 'default', sessionId: w.main.id, title: '又一份方案', markdown: '```decide\n再选一次\n- A\n```' })
        const newest = w.store.reports.listForSessions('default', [w.main.id], 0)[0]!
        w.store.employeeItems.addEvent({ itemId: mail.id, namespace: 'default', sessionId: w.main.id, turnIndex: 100, userMessageId: null, kind: 'report', note: '新方案', reportId: newest.id, at: newest.createdAt })
        expect(state()).toMatchObject({ status: 'open' })
        expect(state().decide?.title).toBe('又一份方案')
    })

    it('drops malformed entries of the model reply', () => {
        expect(parseRecorderReply('nothing', 2)).toBeNull()
        expect(parseRecorderReply('{"turns":[{"n":9,"item":"x"},{"n":1,"item":"new:A","kind":"weird","note":"n"}],"items":[{"item":""}]}', 2))
            .toEqual({ turns: [{ n: 1, item: 'new:A', kind: 'progress', note: 'n' }], items: [] })
    })
})
