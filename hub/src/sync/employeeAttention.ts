import type { Store, StoredEmployee } from '../store'
import type { StoredMessage, StoredReport } from '../store/types'

/**
 * What a digital employee waits on the user for. Every job ends with a report from the employee's main session, so
 * three rules cover it, with no guessing:
 * - decide (待你拍板): a report of a main session with a ```decide block, and the user has not answered it: no choice
 *   sent from the report page, and no message from the user in that session after the report;
 * - unread (报告未看): a report of a main session the user has not opened;
 * - unclosed (没收尾): the user wrote to a main session, no report of that session came after it, and the session has
 *   been idle for UNCLOSED_AFTER_MS since. One item per session: the newest ask, with the number of open asks. Very
 *   short lines ("好的", "继续"), commands and messages from HAQI do not count. "不用报告" closes the asks of the
 *   session up to that message.
 */
export type AttentionKind = 'decide' | 'unread' | 'unclosed'

export type AttentionItem = {
    kind: AttentionKind
    at: number
    title: string
    sessionId: string
    reportId: string | null
    /**
     * decide only, with includeChatAnswered: the user wrote in the chat after the report, which may or may not be
     * the answer. The ledger decides by the thing the recorder filed it under.
     */
    chatAnswered?: boolean
    /** unclosed: how many open asks the session has (the item shows the newest). 1 for the other kinds. */
    count: number
    /** /share/r/<token> of the newest live share link of the report; null when it has none. */
    shareUrl: string | null
    messageId: string | null
}

export type AttentionCounts = Record<AttentionKind, number>

/** Reports and asks older than this are history, not attention. */
export const ATTENTION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
/** An ask counts as unclosed once the session has been idle this long after it without a report. */
export const UNCLOSED_AFTER_MS = 30 * 60 * 1000
/** A line this short or shorter is an acknowledgement, not a job. */
const SHORT_LINE = 6

type SessionState = { active: boolean; busy: boolean } | null

function userText(message: StoredMessage): string | null {
    const content = message.content as { role?: unknown; content?: { type?: unknown; text?: unknown } } | null
    if (!content || content.role !== 'user' || content.content?.type !== 'text' || typeof content.content.text !== 'string') return null
    return content.content.text
}

/**
 * Texts that come in as user messages but are not from the user: HAQI notices and task prompts ("[HAQI ...",
 * "[HAQI_TASK_...]"), a quoted session ("[会话 ..."), CLI command output ("<local-command-stdout>"), slash commands, the
 * run prompt of a scheduled run, and the compaction prompt.
 */
const NOT_FROM_USER = ['[HAQI', '[会话 ', '<', '/', '这次运行以数字员工「', '上下文快满了。']

export function fromUser(text: string): boolean {
    const trimmed = text.trim()
    return trimmed.length > 0 && !NOT_FROM_USER.some((prefix) => trimmed.startsWith(prefix))
}

/** A line the user wrote that asks for work: not an acknowledgement. */
function isUserAsk(text: string): boolean {
    return fromUser(text) && text.trim().length > SHORT_LINE
}

function excerpt(text: string, max = 80): string {
    const line = text.replace(/\s+/g, ' ').trim()
    return line.length > max ? `${line.slice(0, max)}…` : line
}

/** The employee's main sessions, now and before: its sessions that are not clones, task sessions or scheduled runs. */
export function mainSessionIds(store: Store, namespace: string, employee: StoredEmployee): string[] {
    const ids = new Set(store.sessions.idsForEmployee(namespace, employee.id))
    if (employee.mainSessionId) ids.add(employee.mainSessionId)
    return [...ids].filter((id) => {
        if (id === employee.mainSessionId) return true
        if (store.employees.session(id, namespace)) return false
        const tags = (store.sessions.getSessionByNamespace(id, namespace)?.metadata as { tags?: string[] } | null)?.tags ?? []
        return !tags.includes('scheduled')
    })
}

function shareUrl(store: Store, report: StoredReport, now: number): string | null {
    const share = store.reports.listSharesByNamespace(report.id, report.namespace)
        .find((item) => item.expiresAt === null || item.expiresAt > now)
    return share ? `/share/r/${share.token}` : null
}

export function computeAttention(
    store: Store,
    namespace: string,
    employee: StoredEmployee,
    sessionState: (sessionId: string) => SessionState,
    now: number,
    options: { includeChatAnswered?: boolean } = {}
): AttentionItem[] {
    const since = now - ATTENTION_WINDOW_MS
    const sessionIds = mainSessionIds(store, namespace, employee)
    const reports = store.reports.listForSessions(namespace, sessionIds, since)
    const states = store.attention.states(reports.map((report) => report.id))
    const closedUntil = store.attention.closedUntil(sessionIds)
    const items: AttentionItem[] = []

    // The user's own lines per session in the window, oldest first. An old main session with nothing new is skipped.
    const userLines = new Map<string, Array<{ message: StoredMessage; text: string }>>()
    const newestAt = new Map<string, number>()
    for (const sessionId of sessionIds) {
        const session = store.sessions.getSessionByNamespace(sessionId, namespace)
        if (session && session.updatedAt < since) continue
        // A main session hands the work to clones, so its newest 200 messages reach back past any open ask.
        const messages = store.messages.getMessages(sessionId, 200)
        newestAt.set(sessionId, messages.reduce((max, message) => Math.max(max, message.createdAt), 0))
        const lines: Array<{ message: StoredMessage; text: string }> = []
        for (const message of messages) {
            if (message.createdAt <= since) continue
            const text = userText(message)
            if (text && fromUser(text)) lines.push({ message, text })
        }
        userLines.set(sessionId, lines.sort((a, b) => a.message.createdAt - b.message.createdAt))
    }

    for (const report of reports) {
        const state = states.get(report.id)
        const sessionId = report.sessionId ?? ''
        const base = { at: report.createdAt, title: report.title, sessionId, reportId: report.id, count: 1, shareUrl: shareUrl(store, report, now), messageId: null }
        if (/```decide\b/.test(report.markdown)) {
            // The report page sends the choice as "用户在报告「<title>」…"; when the report's session was offline it
            // lands in the resumed session, which can have a new id. A reply in the report's own chat counts too.
            const marker = `用户在报告「${report.title}」`
            const answeredInChat = (userLines.get(sessionId) ?? []).some((line) => line.message.createdAt > report.createdAt)
                || [...userLines.values()].some((lines) => lines.some((line) => line.message.createdAt > report.createdAt && line.text.startsWith(marker)))
            if (!state?.answeredAt && answeredInChat && options.includeChatAnswered) items.push({ kind: 'decide', ...base, chatAnswered: true })
            else if (!state?.answeredAt && !answeredInChat) items.push({ kind: 'decide', ...base })
            else if (!state?.readAt && !state?.answeredAt && !answeredInChat) items.push({ kind: 'unread', ...base })
        } else if (!state?.readAt && !state?.answeredAt) {
            items.push({ kind: 'unread', ...base })
        }
    }

    // Unclosed asks: per main session, the user's asks after its last report and after the last "不用报告".
    const lastReportAt = new Map<string, number>()
    for (const report of reports) {
        if (report.sessionId) lastReportAt.set(report.sessionId, Math.max(lastReportAt.get(report.sessionId) ?? 0, report.createdAt))
    }
    for (const [sessionId, lines] of userLines) {
        if (sessionState(sessionId)?.busy) continue
        if (now - (newestAt.get(sessionId) ?? 0) < UNCLOSED_AFTER_MS) continue
        const after = Math.max(lastReportAt.get(sessionId) ?? 0, closedUntil.get(sessionId) ?? 0)
        const seen = new Set<string>()
        const asks = lines.filter((line) => {
            if (line.message.createdAt <= after || !isUserAsk(line.text)) return false
            // The same text sent twice (a resend) is one ask.
            const key = line.text.trim()
            if (seen.has(key)) return false
            seen.add(key)
            return true
        })
        const newest = asks[asks.length - 1]
        if (!newest) continue
        items.push({ kind: 'unclosed', at: newest.message.createdAt, title: excerpt(newest.text), sessionId, reportId: null, count: asks.length, shareUrl: null, messageId: newest.message.id })
    }

    const order: Record<AttentionKind, number> = { decide: 0, unclosed: 1, unread: 2 }
    return items.sort((a, b) => order[a.kind] - order[b.kind] || b.at - a.at)
}

export function countAttention(items: AttentionItem[]): AttentionCounts {
    const counts: AttentionCounts = { decide: 0, unread: 0, unclosed: 0 }
    for (const item of items) counts[item.kind] += 1
    return counts
}
