import { describe, expect, it } from 'bun:test'
import type { ClaudeAccountPool } from '@hapi/protocol/schemas'
import { ACCOUNT_DEAD_TTL_MS, ClaudeAccountRescue, readAccountCheck, type AccountCheck, type RescueSession } from './accountRescue'

const POOL: ClaudeAccountPool = {
    initialAccount: 'acc-d',
    autoSwitch: true,
    profiles: [
        { id: 'acc-a', email: 'a@example.com', trustGroup: 'personal', enabled: true },
        { id: 'acc-b', email: 'b@example.com', trustGroup: 'personal', enabled: false },
        { id: 'acc-c', email: 'c@example.com', trustGroup: 'personal', enabled: true },
        { id: 'acc-d', email: 'd@example.com', trustGroup: 'personal', enabled: true },
        { id: 'acc-w', email: 'w@example.com', trustGroup: 'work', enabled: true }
    ]
}

function harness(states: Record<string, AccountCheck>) {
    let now = 1_000_000
    const calls: string[] = []
    const rescue = new ClaudeAccountRescue({
        check: async (_m, id) => { calls.push(id); return states[id] ?? 'unknown' },
        pool: async () => POOL,
        now: () => now
    })
    return { rescue, calls, states, advance: (ms: number) => { now += ms } }
}

const session = (id: string, accountId: string): RescueSession => ({ id, machineId: 'm1', accountId, accountEmail: `${accountId}@example.com`, automatic: false })

describe('ClaudeAccountRescue', () => {
    it('reads the machine check: a logout or a wrong identity is dead, a check that did not run is unknown', () => {
        expect(readAccountCheck({ email: 'a@example.com', checkedAt: 1 })).toBe('ok')
        expect(readAccountCheck({ error: '账号 a@example.com 尚未在隔离目录登录，请先执行 …' })).toBe('dead')
        expect(readAccountCheck({ error: '实际登录身份或鉴权方式与账号配置不符，已阻止启动' })).toBe('dead')
        expect(readAccountCheck({ error: '无法确认 Claude 登录状态' })).toBe('unknown')
        expect(readAccountCheck(null)).toBe('unknown')
    })

    it('moves off a dead login to the default account first, within the trust group, skipping disabled and dead ones', async () => {
        const h = harness({ 'acc-a': 'dead', 'acc-c': 'ok', 'acc-d': 'dead', 'acc-w': 'ok' })
        expect((await h.rescue.replacement('m1', 'acc-a'))?.id).toBe('acc-c')
        expect(h.calls).toEqual(['acc-a', 'acc-d', 'acc-c'])
    })

    it('leaves a session alone when its login is fine or cannot be checked', async () => {
        const h = harness({ 'acc-a': 'ok', 'acc-c': 'unknown' })
        expect(await h.rescue.replacement('m1', 'acc-a')).toBeNull()
        expect(await h.rescue.replacement('m1', 'acc-c')).toBeNull()
        // Both results are kept for a while: no second check.
        await h.rescue.replacement('m1', 'acc-a')
        await h.rescue.replacement('m1', 'acc-c')
        expect(h.calls).toEqual(['acc-a', 'acc-c'])
    })

    it('checks a dead login again after a short while, so a fresh login is seen', async () => {
        const h = harness({ 'acc-a': 'dead', 'acc-c': 'dead', 'acc-d': 'dead' })
        expect(await h.rescue.replacement('m1', 'acc-a')).toBeNull()
        h.states['acc-c'] = 'ok'
        expect(await h.rescue.replacement('m1', 'acc-a')).toBeNull()
        h.advance(ACCOUNT_DEAD_TTL_MS + 1)
        expect((await h.rescue.replacement('m1', 'acc-a'))?.id).toBe('acc-c')
    })

    it('a sweep moves each session on a dead login and tells a session with no way out once', async () => {
        const h = harness({ 'acc-a': 'dead', 'acc-c': 'ok', 'acc-d': 'dead', 'acc-w': 'dead' })
        const moves: string[] = []
        const stuck: string[] = []
        const move = async (s: RescueSession, to: { id: string }) => { moves.push(`${s.id}->${to.id}`); return `${s.id}-new` }
        const result = await h.rescue.sweep([session('s1', 'acc-a'), session('s2', 'acc-c'), session('s3', 'acc-w')], move, (s) => stuck.push(s.id))
        expect(moves).toEqual(['s1->acc-c'])
        expect(result).toEqual([{ from: 's1', to: 's1-new', account: 'acc-c' }])
        expect(stuck).toEqual(['s3'])
        // Later passes leave it alone: no notice, no check, no try.
        h.advance(ACCOUNT_DEAD_TTL_MS + 1)
        const before = h.calls.length
        await h.rescue.sweep([session('s3', 'acc-w')], move, (s) => stuck.push(s.id))
        expect(stuck).toEqual(['s3'])
        expect(h.calls.length).toBe(before)
    })

    it('a sweep checks each account and reads each pool once, however many sessions use them', async () => {
        const h = harness({ 'acc-a': 'dead', 'acc-c': 'ok', 'acc-d': 'dead', 'acc-w': 'unknown' })
        let pools = 0
        const rescue = new ClaudeAccountRescue({
            check: async (_m, id) => { h.calls.push(id); return h.states[id] ?? 'unknown' },
            pool: async () => { pools += 1; return POOL },
            now: () => 1_000_000
        })
        const sessions = ['s1', 's2', 's3', 's4'].map((id) => session(id, 'acc-a')).concat([session('s5', 'acc-w'), session('s6', 'acc-w')])
        await rescue.sweep(sessions, async (s) => `${s.id}-new`, () => {})
        expect(h.calls.sort()).toEqual(['acc-a', 'acc-c', 'acc-d', 'acc-w'])
        expect(pools).toBe(1)
    })
})
