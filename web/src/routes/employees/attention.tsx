import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import type { ApiClient } from '@/api/client'
import type { Employee, EmployeeAttentionCounts, EmployeeAttentionItem, EmployeeAttentionKind, LedgerEvent, LedgerThing } from '@/types/api'
import { CountBadge, DotBadge } from '@/components/ui/badge'
import { FitText } from '@/components/ui/FitText'
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, FileIcon } from '@/components/mobile/icons'
import { useEmployeeAttentionActions, useEmployeeLedger } from '@/hooks/queries/useEmployeeAttention'
import { useTranslation } from '@/lib/use-translation'
import { cn } from '@/lib/utils'
import { EmployeeFace } from '@/routes/workbench/parts'

const KINDS: EmployeeAttentionKind[] = ['decide', 'unclosed', 'unread']

const CAUTION = 'text-[var(--app-badge-warning-text)]'
const INFO = 'text-[var(--app-badge-info-text)]'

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

/** The counts as marks and numbers, no words: for the staff list and the workbench. Nothing waits → nothing. */
export function AttentionMarks(props: { counts: EmployeeAttentionCounts | undefined }) {
    const counts = props.counts
    if (!counts) return null
    const marks = KINDS.filter((kind) => counts[kind] > 0)
    if (marks.length === 0) return null
    return (
        <span className="flex shrink-0 items-center gap-3">
            {marks.map((kind) => (
                <span key={kind} className="flex items-center gap-1 tabular-nums text-[var(--social-fg-muted)]">
                    <StateMark state={kind} />
                    {counts[kind]}
                </span>
            ))}
        </span>
    )
}

type ThingState = 'decide' | 'unclosed' | 'open' | 'done'

function thingState(thing: LedgerThing): ThingState {
    if (thing.decide) return 'decide'
    if (thing.unclosed) return 'unclosed'
    return thing.status
}

/**
 * The state as one mark, no words (the name is the tooltip and the accessible label): a filled orange dot =
 * 待你拍板, an orange ring = 没收尾, a blue dot = an unread report, a grey tick = done. In progress has no mark.
 */
export function StateMark(props: { state: ThingState | 'unread'; className?: string }) {
    const { t } = useTranslation()
    const label = props.state === 'unread' ? t('employees.attention.unread.label') : t(`employees.ledger.state.${props.state}`)
    const box = cn('inline-flex h-3 w-3 shrink-0 items-center justify-center', props.className)
    if (props.state === 'open') return <span className={box} aria-hidden="true" />
    if (props.state === 'done') return <span className={box} title={label} aria-label={label} role="img"><CheckIcon className="h-3 w-3 text-[var(--social-fg-subtle)]" /></span>
    const dot = props.state === 'decide'
        ? 'h-2.5 w-2.5 rounded-full bg-[var(--social-warning)]'
        : props.state === 'unclosed'
            ? 'h-2.5 w-2.5 rounded-full border-2 border-[var(--social-warning)]'
            : 'h-2 w-2 rounded-full bg-[var(--social-info)]'
    return <span className={box} title={label} aria-label={label} role="img"><span className={dot} /></span>
}

/** "10:23" today, "12-19" before: short enough to sit beside one line of text. */
function shortTime(at: number): string {
    const date = new Date(at)
    const pad = (value: number) => String(value).padStart(2, '0')
    return new Date().toDateString() === date.toDateString()
        ? `${pad(date.getHours())}:${pad(date.getMinutes())}`
        : `${date.getMonth() + 1}-${pad(date.getDate())}`
}

const STEP_CLASS = 'flex min-w-0 flex-1 items-center gap-3 rounded-md py-1.5 text-left hover:bg-[var(--social-muted)]'
const TEXT_BUTTON = 'shrink-0 rounded-md px-2 py-1 text-caption1 text-[var(--social-fg-muted)] hover:bg-[var(--social-muted)] hover:text-[var(--social-fg)]'

type Actions = ReturnType<typeof useEmployeeAttentionActions>

/** One step of a thing, one line: when and what. The line opens the turn; the file icon opens its report. */
/** Opens a step's turn: the employee page shows it in place; without it the step links to the session page. */
export type OpenTurn = (target: { employeeId: string; sessionId: string; turnIndex: number }) => void

function EventRow(props: { event: LedgerEvent; employeeId: string; unreadReports: Set<string>; actions: Actions; onOpenTurn?: OpenTurn }) {
    const { t } = useTranslation()
    const { event } = props
    const unread = Boolean(event.reportId && props.unreadReports.has(event.reportId))
    const stepBody = (
        <>
            <span className="w-10 shrink-0 text-caption1 tabular-nums text-[var(--social-fg-subtle)]">{shortTime(event.at)}</span>
            <FitText kind="preview" text={event.note} className={cn('min-w-0 flex-1 text-footnote', event.kind === 'decision' || event.kind === 'ask' ? 'text-[var(--social-fg)]' : 'text-[var(--social-fg-muted)]')} />
        </>
    )
    return (
        <li className="flex min-h-9 items-center gap-2">
            {props.onOpenTurn ? (
                <button
                    type="button"
                    title={t('employees.ledger.openTurn')}
                    onClick={() => props.onOpenTurn!({ employeeId: props.employeeId, sessionId: event.sessionId, turnIndex: event.turnIndex })}
                    className={STEP_CLASS}
                >
                    {stepBody}
                </button>
            ) : (
                <Link to="/sessions/$sessionId" params={{ sessionId: event.sessionId }} search={{ turn: event.turnIndex }} title={t('employees.ledger.openTurn')} className={STEP_CLASS}>
                    {stepBody}
                </Link>
            )}
            {event.shareUrl ? (
                <a
                    href={event.shareUrl}
                    target="_blank"
                    rel="noreferrer"
                    title={t('employees.ledger.openReport')}
                    aria-label={t('employees.ledger.openReport')}
                    className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-md hover:bg-[var(--social-muted)]', unread ? INFO : 'text-[var(--social-fg-subtle)]')}
                    onClick={() => { if (unread && event.reportId) props.actions.read.mutate(event.reportId) }}
                >
                    <FileIcon className="h-4 w-4" />
                </a>
            ) : null}
        </li>
    )
}

/**
 * One thing (事项), two lines: the mark, the name and the time; the newest progress. A tap unfolds its history,
 * newest first, one line per step. The employee shows as the avatar only (the global table).
 */
function ThingRow(props: { thing: LedgerThing; employee: Employee | null; actions: Actions; onOpenTurn?: OpenTurn }) {
    const { t } = useTranslation()
    const { thing, actions } = props
    const [open, setOpen] = useState(false)
    const state = thingState(thing)
    const unreadReports = new Set(thing.unread.map((entry) => entry.reportId).filter((id): id is string => Boolean(id)))
    const events = [...thing.events].reverse()
    return (
        <li>
            <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="flex w-full items-center gap-2.5 py-2 text-left">
                <StateMark state={state} />
                {props.employee ? <span title={props.employee.name}><EmployeeFace employee={props.employee} size={26} /></span> : null}
                <span className="flex min-w-0 flex-1 flex-col">
                    <span className="flex items-center gap-2">
                        <FitText kind="preview" text={thing.title} className={cn('min-w-0 flex-1 text-subheadline font-semibold', state === 'done' ? 'text-[var(--social-fg-muted)]' : 'text-[var(--social-fg)]')} />
                        {unreadReports.size > 0 ? <StateMark state="unread" /> : null}
                        <span className="shrink-0 text-caption1 tabular-nums text-[var(--social-fg-subtle)]">{shortTime(thing.updatedAt)}</span>
                    </span>
                    {thing.progress ? <FitText kind="preview" text={thing.progress} className="text-footnote text-[var(--social-fg-muted)]" /> : null}
                </span>
            </button>
            {open ? (
                <div className={cn('pb-2', props.employee ? 'pl-[58px]' : 'pl-[22px]')}>
                    <div className="flex flex-wrap gap-1">
                        {thing.decide?.shareUrl ? (
                            <a href={thing.decide.shareUrl} target="_blank" rel="noreferrer" className={cn(TEXT_BUTTON, CAUTION, 'font-semibold')}>{t('employees.ledger.answer')}</a>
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
                        {events.map((event) => <EventRow key={`${event.sessionId}:${event.turnIndex}`} event={event} employeeId={thing.employeeId} unreadReports={unreadReports} actions={actions} onOpenTurn={props.onOpenTurn} />)}
                    </ol>
                </div>
            ) : null}
        </li>
    )
}

/** A report or an ask the recorder has not filed under a thing yet (or with the recorder off): one line. */
function LooseRow(props: { item: EmployeeAttentionItem; employee: Employee | null; actions: Actions; employeeId: string }) {
    const { t } = useTranslation()
    const { item, actions } = props
    const state: ThingState | 'unread' = item.kind
    const body = (
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
            <StateMark state={state} />
            {props.employee ? <span title={props.employee.name}><EmployeeFace employee={props.employee} size={26} /></span> : null}
            <FitText kind="preview" text={item.title} className="min-w-0 flex-1 text-subheadline text-[var(--social-fg)]" />
            <span className="shrink-0 text-caption1 tabular-nums text-[var(--social-fg-subtle)]">{shortTime(item.at)}</span>
        </span>
    )
    return (
        <li className="flex min-h-11 items-center gap-2">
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
    onOpenTurn?: OpenTurn
}) {
    const { t } = useTranslation()
    const [doneOpen, setDoneOpen] = useState(false)
    const live = props.things.filter((thing) => thingState(thing) !== 'done')
    const done = props.things.filter((thing) => thingState(thing) === 'done')
    const face = (employeeId: string | undefined) => (props.employeesById && employeeId ? props.employeesById.get(employeeId) ?? null : null)
    return (
        <div className="flex flex-col">
            <ul className="flex flex-col">
                {live.map((thing) => <ThingRow key={thing.id} thing={thing} employee={face(thing.employeeId)} actions={props.actions} onOpenTurn={props.onOpenTurn} />)}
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
                            {done.map((thing) => <ThingRow key={thing.id} thing={thing} employee={face(thing.employeeId)} actions={props.actions} onOpenTurn={props.onOpenTurn} />)}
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
export function AttentionBar(props: { api: ApiClient | null; employeeId: string; onOpenTurn?: OpenTurn }) {
    const { t } = useTranslation()
    const ledger = useEmployeeLedger(props.api, props.employeeId)
    const actions = useEmployeeAttentionActions(props.api, props.employeeId)
    const [open, setOpen] = useState(false)
    const live = ledger.things.filter((thing) => thingState(thing) !== 'done')
    if (live.length === 0 && ledger.loose.length === 0) return null
    const count = (state: ThingState) => live.filter((thing) => thingState(thing) === state).length
        + (state === 'decide' || state === 'unclosed' ? ledger.loose.filter((item) => item.kind === state).length : 0)
    const unread = ledger.things.filter((thing) => thing.unread.length > 0).length + ledger.loose.filter((item) => item.kind === 'unread').length
    // Folded: a mark and a number per state, no words; in progress is a plain count.
    const marks: Array<{ state: ThingState | 'unread'; n: number }> = [
        { state: 'decide', n: count('decide') },
        { state: 'unclosed', n: count('unclosed') },
        { state: 'unread', n: unread },
    ]
    return (
        <div className="border-b border-[var(--social-divider)] bg-[var(--social-canvas)]">
            <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="mx-auto flex min-h-10 w-full max-w-content items-center gap-4 px-5 text-left">
                {marks.filter((mark) => mark.n > 0).map((mark) => (
                    <span key={mark.state} className="flex items-center gap-1.5 text-footnote font-semibold tabular-nums text-[var(--social-fg)]">
                        <StateMark state={mark.state} />
                        {mark.n}
                    </span>
                ))}
                {count('open') > 0 ? <span className="text-footnote text-[var(--social-fg-muted)]">{t('employees.ledger.openCount', { n: count('open') })}</span> : null}
                <ChevronDownIcon className={cn('ml-auto h-4 w-4 shrink-0 text-[var(--social-fg-subtle)] transition-transform', open ? 'rotate-180' : '')} />
            </button>
            {open ? (
                <div className="mx-auto max-h-[55vh] w-full max-w-content overflow-y-auto px-5 pb-2">
                    <LedgerList
                        things={ledger.things}
                        loose={ledger.loose}
                        employeeId={props.employeeId}
                        actions={actions}
                        // The chat is right below: fold the bar so the turn shows.
                        onOpenTurn={props.onOpenTurn ? (target) => { setOpen(false); props.onOpenTurn!(target) } : undefined}
                    />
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
