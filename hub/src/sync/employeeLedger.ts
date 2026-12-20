import type { Store, StoredEmployee } from '../store'
import type { EmployeeItemEventKind, EmployeeItemStatus } from '../store/employeeItemStore'
import { ATTENTION_WINDOW_MS, computeAttention, type AttentionCounts, type AttentionItem } from './employeeAttention'

/**
 * The ledger (事项表) of an employee: its things (事项), as the recorder grouped them, each with its history and with
 * what it waits on the user for. The three states come from code, not from the model: a thing is 待你拍板 when one
 * of its reports asks a choice the user has not answered, 没收尾 when the user's newest ask to it got no report, and
 * carries an unread dot for each report not opened. Reports and asks the recorder has not filed yet stay as loose
 * entries, so nothing is lost while the recorder is off or behind.
 */
export type LedgerEvent = {
    kind: EmployeeItemEventKind
    note: string
    at: number
    sessionId: string
    turnIndex: number
    reportId: string | null
    shareUrl: string | null
}

export type LedgerThing = {
    id: string
    employeeId: string
    title: string
    progress: string
    status: EmployeeItemStatus
    updatedAt: number
    /** The newest report of the thing that asks a choice the user has not answered. */
    decide: AttentionItem | null
    /** The open ask of the thing: the user wrote, no report came after. */
    unclosed: AttentionItem | null
    unread: AttentionItem[]
    events: LedgerEvent[]
}

export type EmployeeLedger = { things: LedgerThing[]; loose: AttentionItem[] }

/** Done things stay in the ledger this long, folded, then leave it. */
export const LEDGER_DONE_MS = 3 * 24 * 60 * 60 * 1000

function rank(thing: LedgerThing): number {
    if (thing.decide) return 0
    if (thing.unclosed) return 1
    if (thing.status === 'open') return 2
    return 3
}

export function computeLedger(
    store: Store,
    namespace: string,
    employee: StoredEmployee,
    sessionState: Parameters<typeof computeAttention>[3],
    now: number
): EmployeeLedger {
    const attention = computeAttention(store, namespace, employee, sessionState, now, { includeChatAnswered: true })
    const items = store.employeeItems.list(namespace, employee.id, now - LEDGER_DONE_MS)
    const events = store.employeeItems.events(items.map((item) => item.id))
    const reportShare = new Map(attention.filter((entry) => entry.reportId).map((entry) => [entry.reportId!, entry.shareUrl]))
    const shareOf = (reportId: string | null): string | null => {
        if (!reportId) return null
        if (reportShare.has(reportId)) return reportShare.get(reportId) ?? null
        const share = store.reports.listSharesByNamespace(reportId, namespace).find((item) => item.expiresAt === null || item.expiresAt > now)
        return share ? `/share/r/${share.token}` : null
    }

    const byReport = new Map<string, string>()
    const byAsk = new Map<string, string>()
    for (const [itemId, list] of events) {
        for (const event of list) {
            if (event.reportId) byReport.set(event.reportId, itemId)
            if (event.userMessageId) byAsk.set(event.userMessageId, itemId)
        }
    }
    const things = new Map<string, LedgerThing>(items.map((item) => [item.id, {
        id: item.id, employeeId: employee.id, title: item.title, progress: item.progress, status: item.status, updatedAt: item.updatedAt,
        decide: null, unclosed: null, unread: [],
        events: (events.get(item.id) ?? []).filter((event) => event.at >= now - ATTENTION_WINDOW_MS * 4).map((event) => ({
            kind: event.kind, note: event.note, at: event.at, sessionId: event.sessionId, turnIndex: event.turnIndex,
            reportId: event.reportId, shareUrl: shareOf(event.reportId)
        }))
    }]))
    const loose: AttentionItem[] = []
    for (const entry of attention) {
        const itemId = entry.reportId ? byReport.get(entry.reportId) : entry.messageId ? byAsk.get(entry.messageId) : undefined
        const thing = itemId ? things.get(itemId) : undefined
        if (!thing) {
            // Not filed: any reply in the chat after a decide report counts as its answer.
            if (!entry.chatAnswered) loose.push(entry)
            continue
        }
        // Filed: only a later ask or decision of the same thing answers it; a reply about another thing does not.
        if (entry.chatAnswered && (events.get(thing.id) ?? []).some((event) => (event.kind === 'ask' || event.kind === 'decision') && event.at > entry.at)) continue
        // Something waits on the user: the thing is not done, whatever the recorder thought.
        if (thing.status === 'done') thing.status = 'open'
        if (entry.kind === 'decide' && (!thing.decide || entry.at > thing.decide.at)) thing.decide = entry
        else if (entry.kind === 'unclosed') thing.unclosed = entry
        else if (entry.kind === 'unread') thing.unread.push(entry)
    }
    const sorted = [...things.values()].sort((a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt)
    return { things: sorted, loose }
}

/** Badge counts: things (and loose entries) per state; one thing counts once per state. */
export function countLedger(ledger: EmployeeLedger): AttentionCounts {
    const counts: AttentionCounts = { decide: 0, unread: 0, unclosed: 0 }
    for (const thing of ledger.things) {
        if (thing.decide) counts.decide += 1
        if (thing.unclosed) counts.unclosed += 1
        if (thing.unread.length > 0) counts.unread += 1
    }
    for (const entry of ledger.loose) counts[entry.kind] += 1
    return counts
}
