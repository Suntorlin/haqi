import type { Database } from 'bun:sqlite'

/**
 * What the user did with the reports of digital employees, and the asks they closed by hand. The staff attention
 * list (待你拍板 / 报告未看 / 没收尾) is computed from reports and messages; these two tables hold the user's part.
 */
export const ATTENTION_SCHEMA_SQL = `
    CREATE TABLE IF NOT EXISTS report_reads (
        report_id TEXT PRIMARY KEY,
        namespace TEXT NOT NULL,
        read_at INTEGER,
        answered_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS employee_ask_dismissals (
        message_id TEXT PRIMARY KEY,
        namespace TEXT NOT NULL,
        session_id TEXT NOT NULL,
        message_at INTEGER NOT NULL,
        dismissed_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_employee_ask_dismissals_session ON employee_ask_dismissals(session_id);
`

export type ReportReadState = { readAt: number | null; answeredAt: number | null }

export class AttentionStore {
    constructor(private readonly db: Database) {}

    /** The user opened the report. The first time counts. */
    markRead(reportId: string, namespace: string, at = Date.now()): void {
        this.db.prepare(`
            INSERT INTO report_reads (report_id, namespace, read_at) VALUES (?, ?, ?)
            ON CONFLICT(report_id) DO UPDATE SET read_at = COALESCE(read_at, excluded.read_at)
        `).run(reportId, namespace, at)
    }

    /** The user sent choices or notes back from the report page; that also counts as read. */
    markAnswered(reportId: string, namespace: string, at = Date.now()): void {
        this.db.prepare(`
            INSERT INTO report_reads (report_id, namespace, read_at, answered_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(report_id) DO UPDATE SET read_at = COALESCE(read_at, excluded.read_at), answered_at = excluded.answered_at
        `).run(reportId, namespace, at, at)
    }

    states(reportIds: string[]): Map<string, ReportReadState> {
        const out = new Map<string, ReportReadState>()
        if (reportIds.length === 0) return out
        const rows = this.db.prepare(`SELECT report_id, read_at, answered_at FROM report_reads WHERE report_id IN (${reportIds.map(() => '?').join(',')})`)
            .all(...reportIds) as Array<{ report_id: string; read_at: number | null; answered_at: number | null }>
        for (const row of rows) out.set(row.report_id, { readAt: row.read_at, answeredAt: row.answered_at })
        return out
    }

    /** The user said the asks of a session up to this message need no report. */
    dismiss(messageId: string, namespace: string, sessionId: string, messageAt: number, at = Date.now()): void {
        this.db.prepare('INSERT OR REPLACE INTO employee_ask_dismissals (message_id, namespace, session_id, message_at, dismissed_at) VALUES (?, ?, ?, ?, ?)')
            .run(messageId, namespace, sessionId, messageAt, at)
    }

    /** Per session: the newest message the user closed by hand; asks at or before it are closed. */
    closedUntil(sessionIds: string[]): Map<string, number> {
        const out = new Map<string, number>()
        if (sessionIds.length === 0) return out
        const rows = this.db.prepare(`SELECT session_id, MAX(message_at) AS at FROM employee_ask_dismissals WHERE session_id IN (${sessionIds.map(() => '?').join(',')}) GROUP BY session_id`)
            .all(...sessionIds) as Array<{ session_id: string; at: number }>
        for (const row of rows) out.set(row.session_id, row.at)
        return out
    }
}
