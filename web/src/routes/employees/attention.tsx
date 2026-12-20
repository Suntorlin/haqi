import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import type { ApiClient } from '@/api/client'
import type { Employee, EmployeeAttentionCounts, EmployeeAttentionItem, EmployeeAttentionKind, LedgerEvent, LedgerThing } from '@/types/api'
import { CountBadge, DotBadge } from '@/components/ui/badge'
import { FitText } from '@/components/ui/FitText'
import { ChevronDownIcon, ChevronRightIcon } from '@/components/mobile/icons'
import { formatRelativeTime } from '@/components/SessionList'
import { useEmployeeAttentionActions, useEmployeeLedger } from '@/hooks/queries/useEmployeeAttention'
import { useTranslation } from '@/lib/use-translation'
import { cn } from '@/lib/utils'
import { EmployeeFace } from '@/routes/workbench/parts'

type Translate = (key: string, params?: Record<string, string | number>) => string

const KINDS: EmployeeAttentionKind[] = ['decide', 'unclosed', 'unread']

const CAUTION = 'text-[var(--app-badge-warning-text)]'
const INFO = 'text-[var(--app-badge-info-text)]'
const KIND_TONE: Record<EmployeeAttentionKind, string> = { decide: CAUTION, unclosed: CAUTION, unread: INFO }

/** "待你拍板 1 · 没收尾 2 · 报告未看 3", non-zero parts only; null when nothing waits. */
export function attentionSummary(counts: EmployeeAttentionCounts | undefined, t: Translate): string | null {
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

type ThingState = 'decide' | 'unclosed' | 'open' | 'done'

function thingState(thing: LedgerThing): ThingState {
    if (thing.decide) return 'decide'
    if (thing.unclosed) return 'unclosed'
    return thing.status
}

const STATE_TONE: Record<ThingState, string> = {
    decide: CAUTION,
    unclosed: CAUTION,
    open: 'text-[var(--social-fg-muted)]',
    done: 'text-[var(--social-fg-subtle)]',
}

const TEXT_BUTTON = 'shrink-0 rounded-md px-2 py-1 text-caption1 text-[var(--social-fg-muted)] hover:bg-[var(--social-muted)] hover:text-[var(--social-fg)]'

type Actions = ReturnType<typeof useEmployeeAttentionActions>

/** One step of a thing: when, what kind, one line, and the way back to the report and to the turn. */
function EventRow(props: { event: LedgerEvent; unreadReports: Set<string>; actions: Actions }) {
    const { t } = useTranslation()
    const { event } = props
    const when = formatRelativeTime(event.at, t)
    return (
        <li className="flex items-start gap-2 py-1.5">
            <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--social-fg-subtle)]" aria-hidden="true" />
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-caption1 text-[var(--social-fg-subtle)]">
                    <span>{t(`employees.ledger.event.${event.kind}`)}</span>
                    {when ? <span>{when}</span> : null}
                </div>
                <p className="text-footnote leading-5 text-[var(--social-fg)]">{event.note}</p>
            </div>
            {event.shareUrl ? (
                <a
                    href={event.shareUrl}
                    target="_blank"
                    rel="noreferrer"
                    className={cn(TEXT_BUTTON, event.reportId && props.unreadReports.has(event.reportId) ? INFO : '')}
                    onClick={() => { if (event.reportId && props.unreadReports.has(event.reportId)) props.actions.read.mutate(event.reportId) }}
                >
                    {t('employees.ledger.openReport')}
                </a>
            ) : null}
            <Link to="/sessions/$sessionId" params={{ sessionId: event.sessionId }} search={{ turn: event.turnIndex }} className={TEXT_BUTTON}>
                {t('employees.ledger.openTurn')}
            </Link>
        </li>
    )
}

/**
 * One thing (事项): its state, name and newest progress; a tap unfolds its history, oldest first, each step with a
 * link to the report and to the turn it came from. A thing waiting on the user offers the way to answer.
 */
function ThingRow(props: { thing: LedgerThing; employee: Employee | null; actions: Actions }) {
    const { t } = useTranslation()
    const { thing, actions } = props
    const [open, setOpen] = useState(false)
    const state = thingState(thing)
    const when = formatRelativeTime(thing.updatedAt, t)
    const unreadReports = new Set(thing.unread.map((entry) => entry.reportId).filter((id): id is string => Boolean(id)))
    return (
        <li className="border-b border-[var(--social-divider)] last:border-b-0">
            <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="flex w-full items-start gap-3 py-2.5 text-left">
                {props.employee ? <span className="pt-0.5"><EmployeeFace employee={props.employee} size={28} /></span> : null}
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex items-center gap-2 text-caption1">
                        <span className={cn('shrink-0 whitespace-nowrap font-semibold', STATE_TONE[state])}>{t(`employees.ledger.state.${state}`)}</span>
                        {props.employee ? <FitText kind="label" text={props.employee.name} className="min-w-0 text-[var(--social-fg-muted)]" /> : null}
                        {unreadReports.size > 0 ? <DotBadge className="ring-0" /> : null}
                        {when ? <span className="ml-auto shrink-0 whitespace-nowrap text-[var(--social-fg-subtle)]">{when}</span> : null}
                    </span>
                    <FitText kind="title" text={thing.title} className="text-subheadline font-semibold text-[var(--social-fg)]" />
                    {thing.progress ? <FitText kind="preview" text={thing.progress} className="text-footnote text-[var(--social-fg-muted)]" /> : null}
                </span>
                <ChevronRightIcon className={cn('mt-1 h-4 w-4 shrink-0 text-[var(--social-fg-subtle)] transition-transform', open ? 'rotate-90' : '')} />
            </button>
            {open ? (
                <div className={cn('pb-3', props.employee ? 'pl-10' : 'pl-1')}>
                    <div className="flex flex-wrap gap-1 pb-1">
                        {thing.decide?.shareUrl ? (
                            <a href={thing.decide.shareUrl} target="_blank" rel="noreferrer" className={cn(TEXT_BUTTON, CAUTION, 'font-semibold')}>
                                {t('employees.ledger.answer')}
                            </a>
                        ) : null}
                        {thing.unclosed?.messageId ? (
                            <button type="button" className={TEXT_BUTTON} onClick={() => actions.dismiss.mutate({ employeeId: thing.employeeId, messageId: thing.unclosed!.messageId! })}>
                                {t('employees.attention.dismiss')}
                            </button>
                        ) : null}
                        <button type="button" className={TEXT_BUTTON} onClick={() => actions.setStatus.mutate({ thingId: thing.id, status: thing.status === 'done' ? 'open' : 'done' })}>
                            {thing.status === 'done' ? t('employees.ledger.reopen') : t('employees.ledger.markDone')}
                        </button>
                    </div>
                    <ol className="flex flex-col">
                        {thing.events.map((event) => <EventRow key={`${event.sessionId}:${event.turnIndex}`} event={event} unreadReports={unreadReports} actions={actions} />)}
                    </ol>
                </div>
            ) : null}
        </li>
    )
}

/** A report or an ask the recorder has not filed under a thing yet (or with the recorder off). */
function LooseRow(props: { item: EmployeeAttentionItem; employee: Employee | null; actions: Actions; employeeId: string }) {
    const { t } = useTranslation()
    const { item, actions } = props
    const when = formatRelativeTime(item.at, t)
    const body = (
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex items-center gap-2 text-caption1">
                <span className={cn('shrink-0 whitespace-nowrap font-semibold', KIND_TONE[item.kind])}>{t(`employees.attention.${item.kind}.label`)}</span>
                {props.employee ? <FitText kind="label" text={props.employee.name} className="min-w-0 text-[var(--social-fg-muted)]" /> : null}
                {item.count > 1 ? <span className="text-[var(--social-fg-muted)]">{t('employees.attention.asks', { n: item.count })}</span> : null}
                {when ? <span className="text-[var(--social-fg-subtle)]">{when}</span> : null}
            </span>
            <FitText kind="preview" text={item.title} className="text-subheadline text-[var(--social-fg)]" />
        </span>
    )
    return (
        <li className="flex min-h-11 items-center gap-2 border-b border-[var(--social-divider)] last:border-b-0">
            {item.shareUrl ? (
                <a href={item.shareUrl} target="_blank" rel="noreferrer" className="flex min-w-0 flex-1 rounded-lg py-2 hover:bg-[var(--social-muted)]"
                    onClick={() => { if (item.kind === 'unread' && item.reportId) actions.read.mutate(item.reportId) }}>
                    {body}
                </a>
            ) : (
                <Link to="/sessions/$sessionId" params={{ sessionId: item.sessionId }} className="flex min-w-0 flex-1 py-2">{body}</Link>
            )}
            {item.kind === 'unclosed' && item.messageId ? (
                <button type="button" className={TEXT_BUTTON} onClick={() => actions.dismiss.mutate({ employeeId: props.employeeId, messageId: item.messageId! })}>
                    {t('employees.attention.dismiss')}
                </button>
            ) : null}
        </li>
    )
}

/**
 * Things first (待你拍板, 没收尾, 进行中; done ones fold), then what is not filed yet. With employees given, each row
 * shows whose thing it is: the global table.
 */
export function LedgerList(props: {
    things: LedgerThing[]
    loose: Array<EmployeeAttentionItem & { employeeId?: string }>
    employeeId: string
    employeesById?: Map<string, Employee>
    actions: Actions
}) {
    const { t } = useTranslation()
    const [doneOpen, setDoneOpen] = useState(false)
    const live = props.things.filter((thing) => thingState(thing) !== 'done')
    const done = props.things.filter((thing) => thingState(thing) === 'done')
    const face = (employeeId: string | undefined) => (props.employeesById && employeeId ? props.employeesById.get(employeeId) ?? null : null)
    return (
        <div className="flex flex-col">
            <ul className="flex flex-col">
                {live.map((thing) => <ThingRow key={thing.id} thing={thing} employee={face(thing.employeeId)} actions={props.actions} />)}
            </ul>
            {props.loose.length > 0 ? (
                <>
                    <div className="pb-1 pt-3 text-caption1 font-semibold text-[var(--social-fg-muted)]">{t('employees.ledger.loose')}</div>
                    <ul className="flex flex-col">
                        {props.loose.map((item) => (
                            <LooseRow key={`${item.kind}:${item.reportId ?? item.messageId}`} item={item} employee={face(item.employeeId)} actions={props.actions} employeeId={item.employeeId ?? props.employeeId} />
                        ))}
                    </ul>
                </>
            ) : null}
            {done.length > 0 ? (
                <>
                    <button type="button" aria-expanded={doneOpen} onClick={() => setDoneOpen((value) => !value)}
                        className="flex min-h-10 items-center gap-1 pt-2 text-left text-caption1 font-semibold text-[var(--social-fg-muted)]">
                        <ChevronRightIcon className={cn('h-3.5 w-3.5 transition-transform', doneOpen ? 'rotate-90' : '')} />
                        {t('employees.ledger.doneFold', { n: done.length })}
                    </button>
                    {doneOpen ? (
                        <ul className="flex flex-col">
                            {done.map((thing) => <ThingRow key={thing.id} thing={thing} employee={face(thing.employeeId)} actions={props.actions} />)}
                        </ul>
                    ) : null}
                </>
            ) : null}
        </div>
    )
}

/**
 * The ledger above the chat with the employee's main session: the things it works on. Folded it is one line of
 * counts; a tap unfolds the list. Nothing at all → no bar.
 */
export function AttentionBar(props: { api: ApiClient | null; employeeId: string }) {
    const { t } = useTranslation()
    const ledger = useEmployeeLedger(props.api, props.employeeId)
    const actions = useEmployeeAttentionActions(props.api, props.employeeId)
    const [open, setOpen] = useState(false)
    const live = ledger.things.filter((thing) => thingState(thing) !== 'done')
    if (live.length === 0 && ledger.loose.length === 0) return null
    const count = (state: ThingState) => live.filter((thing) => thingState(thing) === state).length
        + (state === 'decide' || state === 'unclosed' ? ledger.loose.filter((item) => item.kind === state).length : 0)
    const parts: Array<{ key: string; n: number; tone: string }> = [
        { key: 'decide', n: count('decide'), tone: CAUTION },
        { key: 'unclosed', n: count('unclosed'), tone: CAUTION },
        { key: 'open', n: count('open'), tone: 'text-[var(--social-fg)]' },
    ]
    const unread = ledger.things.filter((thing) => thing.unread.length > 0).length + ledger.loose.filter((item) => item.kind === 'unread').length
    return (
        <div className="border-b border-[var(--social-divider)] bg-[var(--social-canvas)]">
            <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="mx-auto flex min-h-10 w-full max-w-content items-center gap-3 px-5 text-left">
                {parts.filter((part) => part.n > 0).map((part) => (
                    <span key={part.key} className="flex items-center gap-1 text-footnote">
                        <span className={cn('font-semibold tabular-nums', part.tone)}>{part.n}</span>
                        <span className="text-[var(--social-fg-muted)]">{t(`employees.ledger.state.${part.key}`)}</span>
                    </span>
                ))}
                {unread > 0 ? (
                    <span className="flex items-center gap-1 text-footnote">
                        <span className={cn('font-semibold tabular-nums', INFO)}>{unread}</span>
                        <span className="text-[var(--social-fg-muted)]">{t('employees.attention.unread.label')}</span>
                    </span>
                ) : null}
                <ChevronDownIcon className={cn('ml-auto h-4 w-4 shrink-0 text-[var(--social-fg-subtle)] transition-transform', open ? 'rotate-180' : '')} />
            </button>
            {open ? (
                <div className="mx-auto max-h-[55vh] w-full max-w-content overflow-y-auto px-5 pb-2">
                    <LedgerList things={ledger.things} loose={ledger.loose} employeeId={props.employeeId} actions={actions} />
                    {unread > 1 ? (
                        <div className="flex justify-end pt-1">
                            <button type="button" className={TEXT_BUTTON} onClick={() => actions.readAll.mutate(undefined)}>{t('employees.attention.readAll')}</button>
                        </div>
                    ) : null}
                </div>
            ) : null}
        </div>
    )
}
