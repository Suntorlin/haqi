import type { Database } from 'bun:sqlite'
import { randomUUID } from 'node:crypto'

/**
 * Status reports (send kind=tell) for 小哈. They do not wake 小哈: they wait here, and 小哈 gets them as one digest
 * the next time it wakes for an ask, an answer or the user, or after they waited too long. Kept 14 days.
 */
export const XIAOHA_NOTICE_SCHEMA_SQL = `
    CREATE TABLE IF NOT EXISTS xiaoha_notices (
        id TEXT PRIMARY KEY,
        namespace TEXT NOT NULL,
        from_session_id TEXT NOT NULL,
        from_name TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        delivered_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_xiaoha_notices_pending ON xiaoha_notices(namespace, delivered_at, created_at);
`

export const XIAOHA_NOTICE_KEEP_MS = 14 * 86_400_000

export type XiaohaNotice = { id: string; fromSessionId: string; fromName: string; text: string; createdAt: number }

type Row = { id: string; from_session_id: string; from_name: string; text: string; created_at: number }

export class XiaohaNoticeStore {
    constructor(private readonly db: Database) {}

    add(namespace: string, input: { fromSessionId: string; fromName: string; text: string }, now = Date.now()): XiaohaNotice {
        const id = randomUUID()
        this.db.prepare('INSERT INTO xiaoha_notices (id, namespace, from_session_id, from_name, text, created_at) VALUES (?, ?, ?, ?, ?, ?)')
            .run(id, namespace, input.fromSessionId, input.fromName, input.text, now)
        return { id, ...input, createdAt: now }
    }

    /** Reports not yet given to 小哈, oldest first. */
    pending(namespace: string): XiaohaNotice[] {
        const rows = this.db.prepare('SELECT id, from_session_id, from_name, text, created_at FROM xiaoha_notices WHERE namespace = ? AND delivered_at IS NULL ORDER BY created_at, id')
            .all(namespace) as Row[]
        return rows.map((row) => ({ id: row.id, fromSessionId: row.from_session_id, fromName: row.from_name, text: row.text, createdAt: row.created_at }))
    }

    /** Namespaces with at least one report older than the given time: the sweep sends their digest. */
    namespacesWaitingSince(before: number): string[] {
        const rows = this.db.prepare('SELECT DISTINCT namespace FROM xiaoha_notices WHERE delivered_at IS NULL AND created_at <= ?').all(before) as Array<{ namespace: string }>
        return rows.map((row) => row.namespace)
    }

    markDelivered(ids: string[], now = Date.now()): void {
        const update = this.db.prepare('UPDATE xiaoha_notices SET delivered_at = ? WHERE id = ? AND delivered_at IS NULL')
        for (const id of ids) update.run(now, id)
    }

    prune(now = Date.now()): number {
        return this.db.prepare('DELETE FROM xiaoha_notices WHERE created_at < ?').run(now - XIAOHA_NOTICE_KEEP_MS).changes
    }
}
