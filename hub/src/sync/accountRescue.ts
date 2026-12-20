import type { ClaudeAccountPool } from '@hapi/protocol/schemas'

/**
 * A session keeps the Claude account it was started on. When that login expires, every turn of the session fails
 * ("Failed to authenticate …"), and a resume fails before the first turn. This moves such a session to a logged-in
 * account of the same trust group, through the normal account switch, and says so in the session's timeline.
 * - A resume checks the session's account first and starts it on the new account (the transcript is copied over).
 * - A sweep looks at running, idle sessions every few minutes, so a session is moved before its next message.
 * - A user-pinned account (automatic=false) moves too; the session stays pinned, now to the new account.
 * - Only a clear logout moves a session. A check that cannot run (machine offline, timeout) changes nothing.
 */

export type AccountCheck = 'ok' | 'dead' | 'unknown'
type Profile = ClaudeAccountPool['profiles'][number]

export type AccountRescueHost = {
    /** `claude auth status` for one pool account on the machine. */
    check: (machineId: string, accountId: string) => Promise<AccountCheck>
    pool: (machineId: string) => Promise<ClaudeAccountPool | null>
    now?: () => number
}

export type RescueSession = {
    id: string
    machineId: string
    accountId: string
    accountEmail: string | null
    automatic: boolean
}

/** A good login is checked again after this long; a dead one sooner, so a fresh login is seen quickly. */
export const ACCOUNT_OK_TTL_MS = 10 * 60_000
export const ACCOUNT_DEAD_TTL_MS = 2 * 60_000
/** A check that could not run, and the pool, are kept this long: one sweep asks each account and machine once. */
export const ACCOUNT_UNKNOWN_TTL_MS = 60_000
export const ACCOUNT_SWEEP_INTERVAL_MS = 5 * 60_000

/** Error texts of the machine's account check that mean the account cannot run a session. */
const DEAD_LOGIN = /尚未在隔离目录登录|鉴权方式与账号配置不符|账号不存在/

/** Reads the reply of the machine's claude-accounts-check RPC. */
export function readAccountCheck(reply: unknown): AccountCheck {
    if (reply && typeof reply === 'object' && 'error' in reply) {
        return DEAD_LOGIN.test(String((reply as { error: unknown }).error)) ? 'dead' : 'unknown'
    }
    return reply && typeof reply === 'object' && 'email' in reply ? 'ok' : 'unknown'
}

export function accountMovedNotice(from: string, to: string): string {
    return `原账号 ${from} 已失效，已换到 ${to}`
}

export class ClaudeAccountRescue {
    private readonly checks = new Map<string, { result: AccountCheck; at: number }>()
    private readonly pools = new Map<string, { pool: ClaudeAccountPool | null; at: number }>()
    /** Sessions already told that no account could take them, so the sweep does not repeat it. */
    private readonly stuck = new Set<string>()

    constructor(private readonly host: AccountRescueHost) {}

    private now(): number {
        return this.host.now?.() ?? Date.now()
    }

    async check(machineId: string, accountId: string): Promise<AccountCheck> {
        const key = `${machineId}:${accountId}`
        const cached = this.checks.get(key)
        const ttl = (result: AccountCheck) => result === 'ok' ? ACCOUNT_OK_TTL_MS : result === 'dead' ? ACCOUNT_DEAD_TTL_MS : ACCOUNT_UNKNOWN_TTL_MS
        if (cached && this.now() - cached.at < ttl(cached.result)) return cached.result
        const result = await this.host.check(machineId, accountId).catch((): AccountCheck => 'unknown')
        this.checks.set(key, { result, at: this.now() })
        return result
    }

    /** Forget a result, e.g. after the account failed a turn or the user logged in again. */
    forget(machineId: string, accountId: string): void {
        this.checks.delete(`${machineId}:${accountId}`)
    }

    /**
     * The account to move a session to, or null when its own account is fine (or cannot be checked) or no account
     * of the pool can take it. The pool's default account comes first, then the pool order.
     */
    async replacement(machineId: string, accountId: string): Promise<Profile | null> {
        if (await this.check(machineId, accountId) !== 'dead') return null
        const pool = await this.pool(machineId)
        if (!pool) return null
        const dead = pool.profiles.find((p) => p.id === accountId)
        const candidates = pool.profiles
            .filter((p) => p.enabled && p.id !== accountId && (!dead || p.trustGroup === dead.trustGroup))
            .sort((a, b) => Number(b.id === pool.initialAccount) - Number(a.id === pool.initialAccount))
        for (const profile of candidates) {
            if (await this.check(machineId, profile.id) === 'ok') return profile
        }
        return null
    }

    private async pool(machineId: string): Promise<ClaudeAccountPool | null> {
        const cached = this.pools.get(machineId)
        if (cached && this.now() - cached.at < ACCOUNT_UNKNOWN_TTL_MS) return cached.pool
        const pool = await this.host.pool(machineId).catch(() => null)
        this.pools.set(machineId, { pool, at: this.now() })
        return pool
    }

    /**
     * One pass over running, idle sessions: each one on a dead login moves to a live one. `move` does the switch and
     * returns the new session id, or null. Returns the moves that happened. A session that no account could take is
     * told once and then left alone: later passes do not check or try it again (its next resume still does).
     */
    async sweep(
        sessions: RescueSession[],
        move: (session: RescueSession, to: Profile) => Promise<string | null>,
        stuck: (session: RescueSession) => void
    ): Promise<Array<{ from: string; to: string; account: string }>> {
        const moved: Array<{ from: string; to: string; account: string }> = []
        for (const session of sessions) {
            if (this.stuck.has(session.id)) continue
            const target = await this.replacement(session.machineId, session.accountId)
            if (!target) {
                if (await this.check(session.machineId, session.accountId) === 'dead') {
                    this.stuck.add(session.id)
                    stuck(session)
                }
                continue
            }
            const newId = await move(session, target).catch(() => null)
            if (newId) {
                this.stuck.delete(session.id)
                moved.push({ from: session.id, to: newId, account: target.id })
            }
        }
        return moved
    }
}
