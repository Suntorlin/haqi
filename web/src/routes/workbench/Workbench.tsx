import { useGroups } from '@/hooks/queries/useGroups'
import { useLongPress } from '@/hooks/useLongPress'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ApiClient } from '@/api/client'
import { BottomSheet } from '@/components/mobile/BottomSheet'
import { CheckCircleIcon, CloseIcon, DisclosureIcon } from '@/components/mobile/icons'
import { formatRelativeTime } from '@/components/SessionList'
import { Button } from '@/components/ui/button'
import { Chip } from '@/components/ui/Chip'
import { CountBadge } from '@/components/ui/badge'
import { EmptyState } from '@/components/ui/EmptyState'
import { FeedRow } from '@/components/ui/FeedRow'
import { FitText } from '@/components/ui/FitText'
import { ScrollRow } from '@/components/ui/ScrollRow'
import { StatusText } from '@/components/ui/StatusText'
import { useEmployees, useEmployeesOverview } from '@/hooks/queries/useEmployees'
import { useEmployeesAttention } from '@/hooks/queries/useEmployeeAttention'
import { AttentionMark, attentionSummary } from '@/routes/employees/attention'
import { useNavigate } from '@tanstack/react-router'
import { useSessions } from '@/hooks/queries/useSessions'
import { useTaskActions, useTasks } from '@/hooks/queries/useTasks'
import { visibleWorkTasks } from '@hapi/protocol'
import { useTranslation } from '@/lib/use-translation'
import { cn } from '@/lib/utils'
import type { Employee } from '@/types/api'
import { buildWorkbench, employeeStats, isOld, sortItems, type WorkItem, type WorkState, type WorkbenchModel } from './model'
import { CautionDot, EmployeeFace, NeedText, ownerName, type Owner, type Translate } from './parts'

export type Filter = WorkState | 'all'

const FILTERS: Filter[] = ['need', 'running', 'done', 'all']

/** The title to show: generated titles are locale keys; a task without a name says "untitled". */
export function itemTitle(item: WorkItem, t: Translate): string {
    return item.titleKey ? t(item.titleKey) : item.title || t('workbench.untitled')
}

export function itemWork(item: WorkItem, t: Translate): string {
    return item.workKey ? t(item.workKey) : item.work
}

/** Real sessions, employees and tasks as the workbench model; "now" moves each minute so ages stay right. */
export function useWorkbenchData(api: ApiClient | null) {
    const { t } = useTranslation()
    const { sessions, isLoading: sessionsLoading } = useSessions(api)
    const { employees, isLoading: employeesLoading } = useEmployees(api)
    // Inbox, issues, memories and the last log line of every employee, in one request (null on an older hub).
    const { overview } = useEmployeesOverview(api)
    // 待你拍板 / 没收尾 / 报告未看 of each employee (its main session's reports and asks).
    const attention = useEmployeesAttention(api)
    // The summary keeps the question and options of open decisions (hub summaryView), so it is enough here.
    const { tasks: allTasks, isLoading: tasksLoading } = useTasks(api)
    // An archived task leaves the workbench (counts, lists, chart): /api/tasks still returns it, the group row says it is archived.
    const { groups } = useGroups(api)
    const tasks = useMemo(() => visibleWorkTasks(allTasks, groups), [allTasks, groups])
    const [now, setNow] = useState(() => Date.now())
    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 60_000)
        return () => window.clearInterval(timer)
    }, [])
    const model = useMemo(() => buildWorkbench({ sessions, employees, tasks, now }), [sessions, employees, tasks, now])
    const employeesById = useMemo(() => new Map(employees.map((employee) => [employee.id, employee])), [employees])
    const overviewById = useMemo(() => new Map((overview?.employees ?? []).map((row) => [row.employeeId, row])), [overview])
    const isLoading = sessionsLoading || employeesLoading || tasksLoading
    return useMemo(
        () => ({ api, t, model, employees, employeesById, overview, overviewById, attention, sessions, tasks, now, isLoading }),
        [api, t, model, employees, employeesById, overview, overviewById, attention, sessions, tasks, now, isLoading]
    )
}

export type WorkbenchData = ReturnType<typeof useWorkbenchData>

/** "4 件需要你 · 6 件进行中 · 已完成 3 件" under the page title. */
export function WorkbenchSubtitle(props: { model: WorkbenchModel; ledger?: number }) {
    const { t } = useTranslation()
    const count = (state: WorkState) => props.model.items.filter((item) => item.state === state).length
    // The employees' ledgers (待你拍板 + 没收尾) count as needing the user too, the same as the "需要你" chip.
    const need = count('need') + (props.ledger ?? 0)
    return (
        // Counts wrap to a second line instead of being cut (W5).
        <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1">
            {need > 0 ? <NeedText>{t('workbench.summary.need', { n: need })}</NeedText> : <span>{t('workbench.summary.none')}</span>}
            <span>{t('workbench.summary.rest', { running: count('running'), done: count('done') })}</span>
            {count('idle') > 0 ? <span>{t('workbench.summary.idle', { n: count('idle') })}</span> : null}
        </span>
    )
}

function rowStatus(item: WorkItem, t: Translate): ReactNode {
    // The triangle is for permission requests; every other "needs you" is the caution dot.
    if (item.state === 'need') {
        return item.titleKey === 'workbench.item.approval'
            ? <StatusText tone="caution">{t('workbench.status.need')}</StatusText>
            : <NeedText className="shrink-0">{t('workbench.status.need')}</NeedText>
    }
    if (item.state === 'idle') return <span className="shrink-0">{t('workbench.status.idle')}</span>
    if (item.state === 'done') return <StatusText tone="positive">{t('workbench.status.done')}</StatusText>
    if (item.state === 'running') {
        return item.thinking ? (
            <span className="inline-flex shrink-0 items-center text-[var(--social-fg)]">
                {t('workbench.status.thinking')}
                <span className="typing-dots ml-1 inline-flex items-center" aria-hidden="true"><span /><span /><span /></span>
            </span>
        ) : <span className="shrink-0">{t('workbench.status.running')}</span>
    }
    return null
}

type ListContext = {
    data: WorkbenchData
    filter: Filter
    owner: Owner
    isMobile: boolean
    selectedId: string | null
    onOpen: (item: WorkItem) => void
    onAnswer: (item: WorkItem, label: string) => void
    answering: string | null
    /** Right-click or long-press on a task row: the task menu (rename, copy title, archive, abandon, delete). */
    onMenu?: (item: WorkItem, point: { x: number; y: number }) => void
}

function subtitleOf(item: WorkItem, employees: Map<string, Employee>, t: Translate): string {
    const work = itemWork(item, t)
    return `${ownerName(item.ownerId, employees, t)}${item.clone && item.kind !== 'clone' ? ` › ${t('workbench.clone')}` : ''}${work ? ` · ${work}` : ''}`
}

function DecisionButtons(props: { item: WorkItem; block?: boolean; ctx: Pick<ListContext, 'onAnswer' | 'onOpen' | 'answering'> }) {
    const options = props.item.decision?.options ?? []
    if (options.length === 0) return null
    const busy = props.ctx.answering === props.item.id
    const size = props.block ? 'default' : 'sm'
    // In the sheet, more than two or long options stack, one full-width button each.
    const stack = props.block && (options.length > 2 || options.some((label) => label.length > 12))
    return (
        <div className={cn('flex gap-2', stack ? 'flex-col' : 'flex-wrap', props.block && 'w-full')}>
            {options.map((label, index) => (
                <Button
                    key={label}
                    size={size}
                    variant={index === 0 ? 'default' : 'secondary'}
                    disabled={busy}
                    className={cn(props.block && 'flex-1', stack && 'h-auto min-h-11 whitespace-normal py-2')}
                    onClick={() => props.ctx.onAnswer(props.item, label)}
                >
                    {stack ? label : <FitText kind="label" lines={1} text={label} />}
                </Button>
            ))}
        </div>
    )
}

function ItemRow(props: { item: WorkItem; avatar: boolean; ctx: ListContext }) {
    const { item, ctx } = props
    const employee = item.ownerId ? ctx.data.employeesById.get(item.ownerId) ?? null : null
    const menu = ctx.onMenu && item.taskId ? ctx.onMenu : null
    const press = useLongPress({ onLongPress: (point) => menu?.(item, point), onClick: () => ctx.onOpen(item), disabled: !menu })
    return (
        <div>
            <FeedRow
                avatar={props.avatar ? <EmployeeFace employee={employee} size={44} live={item.state === 'running' && item.thinking} muted={item.state === 'done'} /> : undefined}
                title={itemTitle(item, ctx.data.t)}
                aside={formatRelativeTime(item.at, ctx.data.t) ?? undefined}
                status={ctx.filter === 'all' ? rowStatus(item, ctx.data.t) : undefined}
                subtitle={subtitleOf(item, ctx.data.employeesById, ctx.data.t)}
                // "3 个选项待选" at the end of the second line, so a long subtitle cannot cut it off.
                end={item.decision && item.decision.options.length > 0 ? (
                    <span className="shrink-0 whitespace-nowrap text-caption text-[var(--social-fg-subtle)]">{ctx.data.t('workbench.optionsPending', { n: item.decision.options.length })}</span>
                ) : undefined}
                {...(menu ? press : { onClick: () => ctx.onOpen(item) })}
                aria-current={ctx.selectedId === item.id ? 'page' : undefined}
                className={cn(ctx.selectedId === item.id && 'bg-[var(--social-selected)]', !props.avatar && 'pl-[60px] lg:pl-[52px]')}
            />
        </div>
    )
}

/**
 * Top of "需要你": the employees whose main session waits on the user (待你拍板, 没收尾, 报告未看), most urgent
 * first. A tap opens the employee's chat page, where the ledger lists the items.
 */
function EmployeeAttentionList(props: { data: WorkbenchData }) {
    const { data } = props
    const navigate = useNavigate()
    const rows = data.employees
        .map((employee) => ({ employee, counts: data.attention[employee.id] }))
        .filter((row) => row.counts && row.counts.decide + row.counts.unclosed + row.counts.unread > 0)
        .sort((a, b) => (b.counts!.decide + b.counts!.unclosed) - (a.counts!.decide + a.counts!.unclosed) || b.counts!.unread - a.counts!.unread)
    if (rows.length === 0) return null
    return (
        <div className="pb-2">
            <div className="flex items-center px-5 pb-1 pt-2 text-footnote font-semibold text-[var(--social-fg-muted)]">
                <span className="flex-1">{data.t('workbench.attention.title')}</span>
                <button
                    type="button"
                    className="font-normal hover:text-[var(--social-fg)]"
                    onClick={() => navigate({ to: '/employees', state: { tab: 'things' } as never })}
                >
                    {data.t('employees.ledger.openAll')} ›
                </button>
            </div>
            {rows.map(({ employee, counts }) => (
                <FeedRow
                    key={employee.id}
                    avatar={(
                        <span className="relative inline-flex">
                            <EmployeeFace employee={employee} size={32} />
                            <AttentionMark counts={counts} className="absolute -right-1 -top-1" />
                        </span>
                    )}
                    title={`${employee.emoji ? `${employee.emoji} ` : ''}${employee.name}`}
                    subtitle={attentionSummary(counts, data.t) ?? undefined}
                    onClick={() => navigate({ to: '/employees/$employeeId', params: { employeeId: employee.id } })}
                />
            ))}
        </div>
    )
}

/** Items of the employees' ledgers that need the user (待你拍板 + 没收尾); unread reports are not counted. */
export function urgentAttention(data: WorkbenchData): number {
    return data.employees.reduce((sum, employee) => {
        const counts = data.attention[employee.id]
        return sum + (counts ? counts.decide + counts.unclosed : 0)
    }, 0)
}

function ListEmpty(props: { filter: Filter; owner: Owner; employees: Map<string, Employee> }) {
    const { t } = useTranslation()
    if (props.owner && props.filter === 'all') {
        return <EmptyState variant="page" title={t('workbench.empty.owner', { name: ownerName(props.owner.ownerId, props.employees, t) })} subtitle={t('workbench.empty.ownerHint')} />
    }
    if (props.filter === 'need') {
        return (
            <EmptyState
                variant="page"
                illustration={<CheckCircleIcon className="h-10 w-10 text-[var(--social-success)]" />}
                title={t('workbench.empty.need')}
                subtitle={t('workbench.empty.needHint')}
            />
        )
    }
    return <EmptyState title={t('workbench.empty.list')} />
}

/**
 * "需要你" and a picked owner: one flat list. Questions older than 7 days fold into one row at the end
 * ("超过 7 天 · N 件", 44 high); the rest keep the longest wait first.
 */
function FlatList(props: { items: WorkItem[]; ctx: ListContext }) {
    const { t, now } = props.ctx.data
    const [oldOpen, setOldOpen] = useState(false)
    const recent = props.items.filter((item) => !isOld(item, now))
    const old = props.items.filter((item) => isOld(item, now))
    return (
        <div className="pb-6">
            {recent.map((item) => <ItemRow key={item.id} item={item} avatar ctx={props.ctx} />)}
            {old.length > 0 ? (
                <>
                    <button
                        type="button"
                        aria-expanded={oldOpen}
                        onClick={() => setOldOpen((value) => !value)}
                        className="flex min-h-11 w-full items-center gap-2 px-5 py-2 text-left text-footnote text-[var(--social-fg-muted)] hover:text-[var(--social-fg)]"
                    >
                        <DisclosureIcon className="h-3 w-3 shrink-0" open={oldOpen} />
                        <span>{t('workbench.oldFold', { n: old.length })}</span>
                    </button>
                    {oldOpen ? old.map((item) => <ItemRow key={item.id} item={item} avatar ctx={props.ctx} />) : null}
                </>
            ) : null}
        </div>
    )
}

/**
 * The list grouped by owner. Only owners with work under the current chip get a group, so the list grows with the
 * work, not with the number of employees. Each group folds; under "全部" finished work folds to one row.
 */
function GroupedList(props: { items: WorkItem[]; ctx: ListContext }) {
    const { ctx } = props
    const [closed, setClosed] = useState<Record<string, boolean>>({})
    const { model, employees, employeesById } = ctx.data
    const owners = [...new Set(props.items.map((item) => item.ownerId))]
    const groups = owners
        .map((ownerId) => ({ ownerId, items: props.items.filter((item) => item.ownerId === ownerId), stats: employeeStats(ownerId, model) }))
        .sort((a, b) => b.stats.need - a.stats.need || b.stats.inHand - a.stats.inHand || (a.ownerId === null ? 1 : 0) - (b.ownerId === null ? 1 : 0))
    const idle = employees.length - groups.filter((group) => group.ownerId !== null).length
    return (
        <div className="pb-6">
            {groups.map(({ ownerId, items, stats }) => {
                const key = ownerId ?? '__none'
                const isOpen = !closed[key]
                const employee = ownerId ? employeesById.get(ownerId) ?? null : null
                const open = ctx.filter === 'all' ? items.filter((item) => item.state !== 'done') : items
                const done = ctx.filter === 'all' ? items.filter((item) => item.state === 'done') : []
                return (
                    <section key={key} className="pt-1">
                        <button
                            type="button"
                            aria-expanded={isOpen}
                            onClick={() => setClosed((prev) => ({ ...prev, [key]: !prev[key] }))}
                            className="social-pressable sticky top-0 z-10 flex min-h-[52px] w-full items-center gap-3 bg-[var(--social-canvas)] px-5 py-2 text-left"
                        >
                            <EmployeeFace employee={employee} size={32} live={stats.running > 0 && items.some((item) => item.thinking)} need={stats.need} />
                            <span className="min-w-0 flex-1 text-body font-semibold text-[var(--social-fg)]">{ownerName(ownerId, employeesById, ctx.data.t)}</span>
                            <span className="shrink-0 text-caption tabular-nums text-[var(--social-fg-muted)]">
                                {stats.inHand > 0 ? ctx.data.t('workbench.group.inHand', { n: stats.inHand }) : ctx.data.t('workbench.group.idle')}{stats.clones > 0 ? ctx.data.t('workbench.group.clones', { n: stats.clones }) : ''}
                            </span>
                            <DisclosureIcon className="h-3.5 w-3.5 shrink-0 text-[var(--social-fg-muted)]" open={isOpen} />
                        </button>
                        {isOpen ? (
                            <>
                                {open.map((item) => <ItemRow key={item.id} item={item} avatar={false} ctx={ctx} />)}
                                <DoneFold items={done} ctx={ctx} />
                            </>
                        ) : null}
                    </section>
                )
            })}
            {idle > 0 ? <div className="px-5 pt-4 text-footnote text-[var(--social-fg-subtle)]">{ctx.data.t('workbench.idleStaff', { n: idle })}</div> : null}
            {model.stale > 0 ? <div className="px-5 pt-1 text-footnote text-[var(--social-fg-subtle)]">{ctx.data.t('workbench.stale', { n: model.stale })}</div> : null}
        </div>
    )
}

/** A group's finished work under "全部": one "已完成 n 件" row (44 high), so open work stays on top. */
function DoneFold(props: { items: WorkItem[]; ctx: ListContext }) {
    const [open, setOpen] = useState(false)
    if (props.items.length === 0) return null
    return (
        <div>
            <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpen((value) => !value)}
                className="flex min-h-11 w-full items-center gap-2 py-2 pl-[60px] pr-5 text-left text-footnote text-[var(--social-fg-muted)] hover:text-[var(--social-fg)]"
            >
                <DisclosureIcon className="h-3 w-3 shrink-0" open={open} />
                <StatusText tone="positive">{props.ctx.data.t('workbench.doneFold', { n: props.items.length })}</StatusText>
            </button>
            {open ? props.items.map((item) => <ItemRow key={item.id} item={item} avatar={false} ctx={{ ...props.ctx, filter: 'all' }} />) : null}
        </div>
    )
}

/**
 * The workbench list: status chips on one scrolling row, then the things. "需要你" is one flat queue, the longest wait
 * first; every other chip groups by owner. A picked owner shows as a removable chip.
 */
export function WorkbenchList(props: {
    data: WorkbenchData
    filter: Filter
    onFilter: (filter: Filter) => void
    owner: Owner
    onOwner: (owner: Owner) => void
    /** "概览" is the first chip (W7): picked, the overview stands where the list was. */
    view: 'list' | 'dash'
    onDashboard: () => void
    /** What "概览" shows under the chips; left out, the list stays (the desktop shows the overview elsewhere). */
    dashboard?: ReactNode
    isMobile: boolean
    selectedId: string | null
    onOpen: (item: WorkItem) => void
    /** Desktop split (W19): the chip row sits once in the split head, the list and the overview render the body only. */
    part?: 'all' | 'chips' | 'body'
    onItemMenu?: (item: WorkItem, point: { x: number; y: number }) => void
}) {
    const { data, filter, owner, view } = props
    const part = props.part ?? 'all'
    const picked = view === 'dash' ? 'dash' : filter
    const { api } = data
    const { answerDecision } = useTaskActions(api)
    const [answering, setAnswering] = useState<string | null>(null)
    const chipRowRef = useRef<HTMLDivElement>(null)
    const chipScrolled = useRef(false)

    // Keep the picked chip in view: centre it in the row (instant on first paint, smooth after).
    useLayoutEffect(() => {
        const row = chipRowRef.current
        const chip = row?.querySelector<HTMLElement>(`[data-chip="${picked}"]`)
        if (!row || !chip) return
        const left = chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2
        row.scrollTo({ left: Math.max(0, left), behavior: chipScrolled.current ? 'smooth' : 'auto' })
        chipScrolled.current = true
    }, [picked, owner, props.isMobile])

    const scoped = useMemo(() => data.model.items.filter((item) => !owner || item.ownerId === owner.ownerId), [data.model.items, owner])
    const counts = useMemo(() => {
        const count = (state: WorkState) => scoped.filter((item) => item.state === state).length
        // "需要你" also counts what the employees' ledgers wait on the user for, unless one owner is picked.
        const ledger = owner ? 0 : urgentAttention(data)
        return { need: count('need') + ledger, running: count('running'), idle: count('idle'), done: count('done'), all: scoped.length }
    }, [scoped, owner, data])
    const visible = useMemo(() => sortItems(scoped.filter((item) => filter === 'all' || item.state === filter), filter), [scoped, filter])

    const onAnswer = (item: WorkItem, label: string) => {
        if (!item.decision) return
        setAnswering(item.id)
        void answerDecision(item.decision.taskId, item.decision.decisionId, label).finally(() => setAnswering(null))
    }
    const ctx: ListContext = { data, filter, owner, isMobile: props.isMobile, selectedId: props.selectedId, onOpen: props.onOpen, onAnswer, answering, onMenu: props.onItemMenu }

    return (
        <>
            {part !== 'body' ? <ScrollRow ref={chipRowRef} role="toolbar" aria-label={data.t('workbench.filter.label')} className="gap-2 overscroll-x-none px-5 pb-3 pt-1">
                <Chip data-chip="dash" selected={view === 'dash'} onClick={props.onDashboard}>
                    {data.t('workbench.filter.dash')}
                </Chip>
                {owner && view === 'list' ? (
                    <Chip selected onClick={() => props.onOwner(null)} aria-label={data.t('workbench.owner.clear', { name: ownerName(owner.ownerId, data.employeesById, data.t) })}>
                        <span className="inline-flex max-w-[200px] items-center gap-1">
                            <FitText kind="label" lines={1} text={ownerName(owner.ownerId, data.employeesById, data.t)} />
                            <CloseIcon className="h-3.5 w-3.5 shrink-0" />
                        </span>
                    </Chip>
                ) : null}
                {FILTERS.map((key) => (
                    <Chip key={key} data-chip={key} selected={view === 'list' && filter === key} onClick={() => props.onFilter(key)}>
                        <span className="inline-flex items-center gap-1.5">
                            {key === 'need' && counts.need > 0 ? <CautionDot /> : null}
                            {data.t(`workbench.filter.${key}`)}
                            {key === 'need' ? (
                                <CountBadge count={counts.need} className="ring-0" />
                            ) : (
                                <span className={view === 'list' && filter === key ? '' : 'text-[var(--social-fg-muted)]'}>{counts[key]}</span>
                            )}
                        </span>
                    </Chip>
                ))}
            </ScrollRow> : null}
            {part === 'chips' ? null : view === 'dash' && props.dashboard !== undefined ? (
                props.dashboard
            ) : data.isLoading && data.model.items.length === 0 ? (
                <div className="px-6 py-16 text-center text-footnote text-[var(--social-fg-muted)]">{data.t('mobile.feed.loading')}</div>
            ) : filter === 'need' && !owner ? (
                <>
                    <EmployeeAttentionList data={data} />
                    {visible.length > 0 ? <FlatList items={visible} ctx={ctx} />
                        : urgentAttention(data) === 0 ? <ListEmpty filter={filter} owner={owner} employees={data.employeesById} /> : null}
                </>
            ) : visible.length === 0 ? (
                <ListEmpty filter={filter} owner={owner} employees={data.employeesById} />
            ) : filter === 'need' || owner ? (
                <FlatList items={visible} ctx={ctx} />
            ) : (
                <GroupedList items={visible} ctx={ctx} />
            )}
        </>
    )
}

/** Phone: a decision opens as a sheet with its context and the answer buttons. */
export function DecisionSheet(props: { data: WorkbenchData; item: WorkItem | null; onClose: () => void; onOpenTask: (taskId: string) => void }) {
    const { item, data } = props
    const { answerDecision } = useTaskActions(data.api)
    const [answering, setAnswering] = useState<string | null>(null)
    const employee = item?.ownerId ? data.employeesById.get(item.ownerId) ?? null : null
    const ctx = {
        answering,
        onOpen: () => undefined,
        onAnswer: (target: WorkItem, label: string) => {
            if (!target.decision) return
            setAnswering(target.id)
            void answerDecision(target.decision.taskId, target.decision.decisionId, label)
                .then(() => props.onClose())
                .finally(() => setAnswering(null))
        }
    }
    return (
        <BottomSheet
            open={item !== null}
            onOpenChange={(value) => (value ? undefined : props.onClose())}
            title={item ? itemTitle(item, data.t) : ''}
            hideTitle
            noAutoFocus
            footer={item ? <div className="px-5 pb-2"><DecisionButtons item={item} block ctx={ctx} /></div> : null}
        >
            {item ? (
                <div className="px-5 pb-4">
                    <div className="flex items-center gap-3">
                        <EmployeeFace employee={employee} size={36} />
                        <div className="min-w-0">
                            <div className="text-body font-semibold text-[var(--social-fg)]">{ownerName(item.ownerId, data.employeesById, data.t)}</div>
                            {/* The time wraps instead of being cut (W5). */}
                            <p className="break-words text-footnote text-[var(--social-fg-muted)]">{[itemWork(item, data.t), formatRelativeTime(item.at, data.t)].filter(Boolean).join(' · ')}</p>
                        </div>
                    </div>
                    <div className="mt-4 text-headline text-[var(--social-fg)]">{itemTitle(item, data.t)}</div>
                    {item.decision?.context ? <p className="mt-2 whitespace-pre-wrap text-body text-[var(--social-fg-muted)]">{item.decision.context}</p> : null}
                    {item.taskId ? (
                        <Button variant="secondary" size="sm" className="mt-4" onClick={() => { const taskId = item.taskId!; props.onClose(); props.onOpenTask(taskId) }}>
                            {data.t('workbench.openTask')}
                        </Button>
                    ) : null}
                </div>
            ) : null}
        </BottomSheet>
    )
}
