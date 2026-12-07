import { Hono } from 'hono'
import { z } from 'zod'

import type { Store, StoredGalleryEntry, StoredReport } from '../../store'
import type { WebAppEnv } from '../middleware/auth'
import type { ReportPublicBaseUrlSettings } from '../../config/reportPublicBaseUrl'

/** A new gallery entry stays on show this long unless the user picks another period. */
export const DEFAULT_GALLERY_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000

const putEntrySchema = z.object({
    /** Days from now; null keeps it on show until removed. Leave out to keep the current period. */
    expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
    starred: z.boolean().optional()
})

const candidatesQuerySchema = z.object({
    q: z.string().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    /** Written at or after / before these times (ms). */
    since: z.coerce.number().int().nonnegative().optional(),
    until: z.coerce.number().int().nonnegative().optional(),
    /** The next page: reports written before this time. */
    before: z.coerce.number().int().nonnegative().optional()
})

const candidateDaysQuerySchema = z.object({
    q: z.string().max(500).optional(),
    since: z.coerce.number().int().nonnegative().optional(),
    until: z.coerce.number().int().nonnegative().optional(),
    /** The reader's offset from UTC in minutes (UTC+8 = 480), so days start at local midnight. */
    tz: z.coerce.number().int().min(-840).max(840).optional()
})

/** A share link pasted into the search box: the gallery looks the report up by its token. */
const SHARE_LINK = /\/share\/r\/([A-Za-z0-9_-]{8,})/

/** Inline markdown to plain text: links keep their label, images and code marks go. */
function plainInline(text: string): string {
    return text
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/<[^>]+>/g, '')
        .replace(/[*_~`]+/g, '')
        .replace(/\s+/g, ' ')
        .trim()
}

/** The report's first paragraph: the conclusion the layout guide asks every report to open with. */
export function leadOf(markdown: string, maxChars = 160): string | null {
    const withoutCode = markdown.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, '\n')
    for (const block of withoutCode.split(/\n\s*\n/)) {
        const lines = block.split('\n').map((line) => line.trim()).filter(Boolean)
        if (lines.length === 0) continue
        const first = lines[0] ?? ''
        // Headings, callouts, quotes, tables, lists, rules and images are not the lead.
        if (/^(#|>|\||[-*+]\s|\d+\.\s|---|\*\*\*|!\[|<)/.test(first)) continue
        const text = plainInline(lines.join(' '))
        if (text.length < 8) continue
        return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text
    }
    return null
}

type Stat = { value: string; label: string; note: string; key: boolean }

/** The tiles of the report's first stats block, up to four: the gallery shows them as the work's attributes. */
export function statsOf(markdown: string): Stat[] {
    const block = /^(`{3,}|~{3,})stats[ \t]*\n([\s\S]*?)^\1[ \t]*$/m.exec(markdown)?.[2]
    if (!block) return []
    return block.split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 4).flatMap((line) => {
        const key = line.startsWith('*')
        const [value = '', label = '', note = ''] = line.replace(/^\*\s*/, '').split('|').map((cell) => plainInline(cell))
        return value ? [{ value: value.slice(0, 16), label: label.slice(0, 40), note: note.slice(0, 60), key }] : []
    })
}

/** The key number of the report's first stats block: the line marked with *, or its first line. */
export function keyStatOf(markdown: string): { value: string; label: string } | null {
    const stats = statsOf(markdown)
    const stat = stats.find((entry) => entry.key) ?? stats[0]
    return stat ? { value: stat.value, label: stat.label } : null
}

function toAbsoluteUrl(requestUrl: string, path: string, publicBaseUrl: string): string {
    const base = publicBaseUrl.trim().replace(/\/+$/, '')
    return `${base || new URL(requestUrl).origin}${path}`
}

export function createGalleryRoutes(options: {
    store: Store
    getReportPublicBaseUrl: () => ReportPublicBaseUrlSettings
}): Hono<WebAppEnv> {
    const app = new Hono<WebAppEnv>()
    const reports = options.store.reports

    /**
     * The link a gallery card opens: the report's newest link that is not revoked. A report on show keeps that link
     * open past its expiry, so the gallery makes one only when the report never had one.
     */
    const shareTokenFor = (report: StoredReport, userId: number): string => {
        const existing = reports.listSharesByNamespace(report.id, report.namespace)
            .sort((a, b) => b.createdAt - a.createdAt)[0]
        if (existing) return existing.token
        return reports.createShare({ reportId: report.id, namespace: report.namespace, createdBy: `user:${userId}` }).token
    }

    const coverPath = (report: StoredReport, token: string): string | null => {
        const image = reports.listAssetsByNamespace(report.id, report.namespace)
            .find((asset) => asset.mimeType.toLowerCase().startsWith('image/'))
        return image ? `/share/r/${encodeURIComponent(token)}/assets/${encodeURIComponent(image.id)}` : null
    }

    const toItem = (report: StoredReport, entry: StoredGalleryEntry, requestUrl: string, userId: number) => {
        const token = shareTokenFor(report, userId)
        const sharePath = `/share/r/${encodeURIComponent(token)}`
        return {
            reportId: report.id,
            sessionId: report.sessionId,
            title: report.title,
            status: report.status,
            createdAt: report.createdAt,
            updatedAt: report.updatedAt,
            hasPage: reports.hasPage(report.id),
            lead: leadOf(report.markdown),
            keyStat: keyStatOf(report.markdown),
            stats: statsOf(report.markdown),
            assetCount: reports.listAssetsByNamespace(report.id, report.namespace).length,
            coverPath: coverPath(report, token),
            sharePath,
            shareUrl: toAbsoluteUrl(requestUrl, sharePath, options.getReportPublicBaseUrl().value),
            addedAt: entry.addedAt,
            expiresAt: entry.expiresAt,
            starredAt: entry.starredAt
        }
    }

    app.get('/gallery', (c) => {
        const namespace = c.get('namespace')
        const items = reports.listGallery(namespace)
            .map(({ entry, report }) => toItem(report, entry, c.req.url, c.get('userId')))
        return c.json({ items })
    })

    app.get('/gallery/candidates', (c) => {
        const namespace = c.get('namespace')
        const parsed = candidatesQuerySchema.safeParse(c.req.query())
        if (!parsed.success) {
            return c.json({ error: 'Invalid query' }, 400)
        }
        const query = parsed.data.q?.trim() ?? ''
        const limit = parsed.data.limit ?? 40

        // A pasted share link finds its report, in the gallery or not.
        const token = SHARE_LINK.exec(query)?.[1]
        const found = token ? reports.getShareByToken(token) : null
        const byLink = found ? reports.getReportByNamespace(found.reportId, namespace) : null
        const list = token
            ? (byLink ? [byLink] : [])
            : reports.listGalleryCandidates(namespace, {
                query,
                limit,
                since: parsed.data.since ?? null,
                until: parsed.data.until ?? null,
                before: parsed.data.before ?? null
            })

        return c.json({
            candidates: list.map((report) => ({
                reportId: report.id,
                title: report.title,
                status: report.status,
                createdAt: report.createdAt,
                updatedAt: report.updatedAt,
                lead: leadOf(report.markdown, 90),
                keyStat: keyStatOf(report.markdown),
                inGallery: reports.getGalleryEntry(report.id) !== null
            }))
        })
    })

    /** How the reports not on the wall spread over the days: the picker draws them as a strip of bars. */
    app.get('/gallery/candidates/days', (c) => {
        const parsed = candidateDaysQuerySchema.safeParse(c.req.query())
        if (!parsed.success) {
            return c.json({ error: 'Invalid query' }, 400)
        }
        const days = reports.countGalleryCandidatesByDay(c.get('namespace'), {
            query: parsed.data.q ?? null,
            since: parsed.data.since ?? null,
            until: parsed.data.until ?? null,
            tzOffsetMinutes: parsed.data.tz ?? 0
        })
        return c.json({ days })
    })

    /** A report seen by its share link (a chat turn's report): is it on the wall? */
    app.get('/gallery/by-token/:token', (c) => {
        const namespace = c.get('namespace')
        const share = reports.getShareByToken(c.req.param('token'))
        const report = share ? reports.getReportByNamespace(share.reportId, namespace) : null
        if (!report) {
            return c.json({ error: 'Report not found' }, 404)
        }
        const entry = reports.getGalleryEntry(report.id)
        return c.json({ reportId: report.id, inGallery: entry !== null, starred: entry?.starredAt != null })
    })

    app.put('/gallery/:reportId', async (c) => {
        const namespace = c.get('namespace')
        const report = reports.getReportByNamespace(c.req.param('reportId'), namespace)
        if (!report) {
            return c.json({ error: 'Report not found' }, 404)
        }
        const parsed = putEntrySchema.safeParse(await c.req.json().catch(() => ({})))
        if (!parsed.success) {
            return c.json({ error: 'Invalid body' }, 400)
        }

        const isNew = reports.getGalleryEntry(report.id) === null
        const days = parsed.data.expiresInDays !== undefined
            ? parsed.data.expiresInDays
            : isNew ? DEFAULT_GALLERY_DAYS : undefined
        const entry = reports.putGalleryEntry({
            reportId: report.id,
            namespace,
            expiresAt: days === undefined ? undefined : days === null ? null : Date.now() + days * DAY_MS,
            starred: parsed.data.starred
        })
        const full = reports.getReportByNamespace(report.id, namespace) ?? report
        return c.json({ item: toItem(full, entry, c.req.url, c.get('userId')) }, isNew ? 201 : 200)
    })

    app.delete('/gallery/:reportId', (c) => {
        const removed = reports.removeGalleryEntry(c.req.param('reportId'), c.get('namespace'))
        return removed ? c.json({ ok: true }) : c.json({ error: 'Not in the gallery' }, 404)
    })

    return app
}
