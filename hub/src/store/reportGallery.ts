import type { Database } from 'bun:sqlite'

import type { StoredGalleryEntry, StoredReport } from './types'
import { safeJsonParse } from './json'

type DbGalleryRow = {
    report_id: string
    namespace: string
    added_at: number
    expires_at: number | null
    starred_at: number | null
}

/** A report row cut to its first part: the gallery reads only the lead, the key number and the first image. */
type DbGalleryReportRow = DbGalleryRow & {
    id: string
    session_id: string | null
    task_id: string | null
    title: string
    status: string
    head: string
    metadata: string | null
    created_at: number
    updated_at: number
}

/** How much of the markdown the gallery reads: enough for the lead and the first stats block. */
const HEAD_CHARS = 6000

function toEntry(row: DbGalleryRow): StoredGalleryEntry {
    return {
        reportId: row.report_id,
        namespace: row.namespace,
        addedAt: row.added_at,
        expiresAt: row.expires_at,
        starredAt: row.starred_at
    }
}

function toReport(row: DbGalleryReportRow): StoredReport {
    return {
        id: row.id,
        namespace: row.namespace,
        sessionId: row.session_id,
        taskId: row.task_id,
        title: row.title,
        status: row.status,
        markdown: row.head,
        metadata: row.metadata ? safeJsonParse(row.metadata) : null,
        createdAt: row.created_at,
        updatedAt: row.updated_at
    }
}

/** On show: starred, kept until removed, or not yet expired. */
export function isEntryOnShow(entry: StoredGalleryEntry, now: number = Date.now()): boolean {
    return entry.starredAt !== null || entry.expiresAt === null || entry.expiresAt > now
}

export function getGalleryEntry(db: Database, reportId: string): StoredGalleryEntry | null {
    const row = db.prepare('SELECT * FROM report_gallery WHERE report_id = ?').get(reportId) as DbGalleryRow | undefined
    return row ? toEntry(row) : null
}

export function listGallery(db: Database, namespace: string): Array<{ entry: StoredGalleryEntry; report: StoredReport }> {
    const rows = db.prepare(`
        SELECT g.*, r.id, r.session_id, r.task_id, r.title, r.status, substr(r.markdown, 1, ${HEAD_CHARS}) AS head,
               r.metadata, r.created_at, r.updated_at
        FROM report_gallery g JOIN reports r ON r.id = g.report_id
        WHERE g.namespace = ?
        ORDER BY g.added_at DESC
    `).all(namespace) as DbGalleryReportRow[]
    return rows.map((row) => ({ entry: toEntry(row), report: toReport(row) }))
}

/**
 * Adds a report to the gallery or changes its entry. expiresAt undefined keeps the current value (a new entry gets
 * null); starred undefined keeps the star.
 */
export function putGalleryEntry(
    db: Database,
    options: { reportId: string; namespace: string; expiresAt?: number | null; starred?: boolean }
): StoredGalleryEntry {
    const now = Date.now()
    const existing = getGalleryEntry(db, options.reportId)
    const expiresAt = options.expiresAt !== undefined ? options.expiresAt : (existing?.expiresAt ?? null)
    const starredAt = options.starred === undefined
        ? (existing?.starredAt ?? null)
        : options.starred ? (existing?.starredAt ?? now) : null
    db.prepare(`
        INSERT INTO report_gallery (report_id, namespace, added_at, expires_at, starred_at)
        VALUES (@report_id, @namespace, @added_at, @expires_at, @starred_at)
        ON CONFLICT(report_id) DO UPDATE SET expires_at = excluded.expires_at, starred_at = excluded.starred_at
    `).run({
        report_id: options.reportId,
        namespace: options.namespace,
        added_at: now,
        expires_at: expiresAt,
        starred_at: starredAt
    })
    const entry = getGalleryEntry(db, options.reportId)
    if (!entry) throw new Error('Failed to save gallery entry')
    return entry
}

export function removeGalleryEntry(db: Database, reportId: string, namespace: string): boolean {
    const result = db.prepare('DELETE FROM report_gallery WHERE report_id = ? AND namespace = ?').run(reportId, namespace)
    return result.changes > 0
}

/** Recent reports not yet in the gallery, newest first; query matches the title. */
export function listGalleryCandidates(
    db: Database,
    namespace: string,
    options: { query?: string | null; limit: number }
): StoredReport[] {
    const query = options.query?.trim() ?? ''
    const like = `%${query.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`
    const rows = db.prepare(`
        SELECT r.id, r.namespace, r.session_id, r.task_id, r.title, r.status, substr(r.markdown, 1, ${HEAD_CHARS}) AS head,
               r.metadata, r.created_at, r.updated_at,
               r.id AS report_id, 0 AS added_at, NULL AS expires_at, NULL AS starred_at
        FROM reports r
        WHERE r.namespace = ?
          AND NOT EXISTS (SELECT 1 FROM report_gallery g WHERE g.report_id = r.id)
          AND (? = '' OR r.title LIKE ? ESCAPE '\\')
        ORDER BY r.updated_at DESC
        LIMIT ?
    `).all(namespace, query, like, options.limit) as DbGalleryReportRow[]
    return rows.map(toReport)
}
