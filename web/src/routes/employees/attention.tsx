import { useState } from 'react'
import type { ApiClient } from '@/api/client'
import type { EmployeeAttentionCounts, EmployeeAttentionItem, EmployeeAttentionKind } from '@/types/api'
import { CountBadge, DotBadge } from '@/components/ui/badge'
import { FitText } from '@/components/ui/FitText'
import { ChevronDownIcon } from '@/components/mobile/icons'
import { formatRelativeTime } from '@/components/SessionList'
import { useEmployeeAttention, useEmployeeAttentionActions } from '@/hooks/queries/useEmployeeAttention'
import { useTranslation } from '@/lib/use-translation'
import { cn } from '@/lib/utils'

const KINDS: EmployeeAttentionKind[] = ['decide', 'unclosed', 'unread']

const KIND_TONE: Record<EmployeeAttentionKind, string> = {
    decide: 'text-[var(--app-badge-warning-text)]',
    unclosed: 'text-[var(--app-badge-warning-text)]',
    unread: 'text-[var(--app-badge-info-text)]',
}

/** "待你拍板 1 · 没收尾 2 · 报告未看 3", non-zero parts only; null when nothing waits. */
export function attentionSummary(counts: EmployeeAttentionCounts | undefined, t: (key: string, params?: Record<string, string | number>) => string): string | null {
    if (!counts) return null
    const parts = KINDS.filter((kind) => counts[kind] > 0).map((kind) => t(`employees.attention.${kind}.count`, { n: counts[kind] }))
    return parts.length > 0 ? parts.join(' · ') : null
}

/**
 * The corner mark on an employee's avatar: an orange count for what needs the user (待你拍板 + 没收尾), else a blue
 * dot when only reports are unread, the same as an unread chat. Nothing waits → nothing.
 */
export function AttentionMark(props: { counts: EmployeeAttentionCounts | undefined; className?: string }) {
    const counts = props.counts
    if (!counts) return null
    const urgent = counts.decide + counts.unclosed
    if (urgent > 0) return <CountBadge count={urgent} className={props.className} />
    if (counts.unread > 0) return <DotBadge className={props.className} />
    return null
}

function AttentionRow(props: {
    item: EmployeeAttentionItem
    onOpen: (item: EmployeeAttentionItem) => void
    onRead: (reportId: string) => void
    onDismiss: (messageId: string) => void
}) {
    const { t } = useTranslation()
    const { item } = props
    const when = formatRelativeTime(item.at, t)
    const opens = item.shareUrl !== null
    // Two lines, so the title keeps the full width on a phone: kind, count and time above, the title below.
    const body = (
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex items-center gap-2 text-caption1">
                <span className={cn('font-semibold', KIND_TONE[item.kind])}>{t(`employees.attention.${item.kind}.label`)}</span>
                {item.count > 1 ? <span className="text-[var(--social-fg-muted)]">{t('employees.attention.asks', { n: item.count })}</span> : null}
                {when ? <span className="text-[var(--social-fg-subtle)]">{when}</span> : null}
            </span>
            <FitText kind="preview" text={item.title} className="text-subheadline text-[var(--social-fg)]" />
        </span>
    )
    return (
        <li className="flex min-h-11 items-center gap-2">
            {opens ? (
                <a
                    href={item.shareUrl!}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => props.onOpen(item)}
                    className="flex min-w-0 flex-1 rounded-lg py-2 hover:bg-[var(--social-muted)]"
                >
                    {body}
                </a>
            ) : (
                <div className="flex min-w-0 flex-1 py-2">{body}</div>
            )}
            {item.kind === 'unread' && item.reportId && !opens ? (
                <button type="button" className="shrink-0 px-2 text-caption1 text-[var(--social-fg-muted)] hover:text-[var(--social-fg)]" onClick={() => props.onRead(item.reportId!)}>
                    {t('employees.attention.markRead')}
                </button>
            ) : null}
            {item.kind === 'unclosed' && item.messageId ? (
                <button type="button" className="shrink-0 px-2 text-caption1 text-[var(--social-fg-muted)] hover:text-[var(--social-fg)]" onClick={() => props.onDismiss(item.messageId!)}>
                    {t('employees.attention.dismiss')}
                </button>
            ) : null}
        </li>
    )
}

/**
 * The ledger above the chat with the employee's main session: what it waits on the user for. Every job ends with a
 * report, so three states cover it: 待你拍板 (a report asks a choice), 没收尾 (a message got no report), 报告未看.
 * Folded it is one line of counts; a tap unfolds the list. Opening a report marks it read; a decide report stays
 * until the user answers on the report page. Nothing waits → no bar.
 */
export function AttentionBar(props: { api: ApiClient | null; employeeId: string }) {
    const { t } = useTranslation()
    const items = useEmployeeAttention(props.api, props.employeeId)
    const { read, readAll, dismiss } = useEmployeeAttentionActions(props.api, props.employeeId)
    const [open, setOpen] = useState(false)
    if (items.length === 0) return null
    const counts: EmployeeAttentionCounts = { decide: 0, unread: 0, unclosed: 0 }
    for (const item of items) counts[item.kind] += 1
    return (
        <div className="border-b border-[var(--social-divider)] bg-[var(--social-canvas)]">
            <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpen((value) => !value)}
                className="mx-auto flex min-h-10 w-full max-w-content items-center gap-3 px-5 text-left"
            >
                {KINDS.filter((kind) => counts[kind] > 0).map((kind) => (
                    <span key={kind} className="flex items-center gap-1 text-footnote">
                        <span className={cn('font-semibold tabular-nums', KIND_TONE[kind])}>{counts[kind]}</span>
                        <span className="text-[var(--social-fg-muted)]">{t(`employees.attention.${kind}.label`)}</span>
                    </span>
                ))}
                <ChevronDownIcon className={cn('ml-auto h-4 w-4 shrink-0 text-[var(--social-fg-subtle)] transition-transform', open ? 'rotate-180' : '')} />
            </button>
            {open ? (
                <div className="mx-auto max-h-[45vh] w-full max-w-content overflow-y-auto px-5 pb-2">
                    <ul className="flex flex-col">
                        {items.map((item) => (
                            <AttentionRow
                                key={`${item.kind}:${item.reportId ?? item.messageId}`}
                                item={item}
                                onOpen={(opened) => { if (opened.kind === 'unread' && opened.reportId) read.mutate(opened.reportId) }}
                                onRead={(reportId) => read.mutate(reportId)}
                                onDismiss={(messageId) => dismiss.mutate(messageId)}
                            />
                        ))}
                    </ul>
                    {counts.unread > 1 ? (
                        <div className="flex justify-end pt-1">
                            <button type="button" className="px-2 py-1 text-caption1 text-[var(--social-fg-muted)] hover:text-[var(--social-fg)]" onClick={() => readAll.mutate()}>
                                {t('employees.attention.readAll')}
                            </button>
                        </div>
                    ) : null}
                </div>
            ) : null}
        </div>
    )
}
