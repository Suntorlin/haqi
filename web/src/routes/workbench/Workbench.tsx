import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQueries } from '@tanstack/react-query'
import { queryKeys } from '@/lib/query-keys'
import { isTaskOpen } from '@/lib/tasks'
import type { ApiClient } from '@/api/client'
import { BottomSheet } from '@/components/mobile/BottomSheet'
import { CautionIcon, CheckCircleIcon, CloseIcon, DisclosureIcon } from '@/components/mobile/icons'
import { formatRelativeTime } from '@/components/SessionList'
import { Button } from '@/components/ui/button'
import { Chip } from '@/components/ui/Chip'
import { CountBadge } from '@/components/ui/badge'
import { EmptyState } from '@/components/ui/EmptyState'
import { FeedRow } from '@/components/ui/FeedRow'
import { FitText } from '@/components/ui/FitText'
import { ScrollRow } from '@/components/ui/ScrollRow'
import { StatusText } from '@/components/ui/StatusText'
import { useEmployees } from '@/hooks/queries/useEmployees'
import { useSessions } from '@/hooks/queries/useSessions'
import { useTaskActions, useTasks } from '@/hooks/queries/useTasks'
import { useTranslation } from '@/lib/use-translation'
import { cn } from '@/lib/utils'
import type { Employee } from '@/types/api'
import { buildWorkbench, employeeStats, sortItems, type WorkItem, type WorkState, type WorkbenchModel } from './model'
import { EmployeeFace, ownerName, type Owner, type Translate } from './parts'

export type Filter = WorkState | 'all'

const FILTERS: Filter[] = ['need', 'queued', 'running', 'done', 'all']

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
    const { tasks: summaries, isLoading: tasksLoading } = useTasks(api)
    // The task list is a summary: decisions lose their question and options, and signals are empty. Open tasks with
    // an open decision load in full (the same cache as the task page, kept fresh by task-updated).
    const detailIds = useMemo(
        () => summaries.filter((task) => isTaskOpen(task) && task.run?.decisions.some((decision) => !decision.answer)).map((task) => task.id),
        [summaries]
    )
    const details = useQueries({
        queries: detailIds.map((id) => ({
            queryKey: queryKeys.task(id),
            queryFn: async () => {
                if (!api) throw new Error('No API client')
                return await api.getTask(id)
            },
            enabled: Boolean(api)
        }))
    })
    // useQueries returns a new array each render; the update times say when a detail changed.
    const detailKey = details.map((query) => query.dataUpdatedAt).join(',')
    const tasks = useMemo(() => {
        const full = new Map(details.map((query) => query.data).filter((task): task is NonNullable<typeof task> => Boolean(task)).map((task) => [task.id, task]))
        // A decision without its question stays out until its task has loaded.
        return summaries.map((task) => full.get(task.id) ?? (detailIds.includes(task.id) && task.run
            ? { ...task, run: { ...task.run, decisions: task.run.decisions.filter((decision) => decision.answer) } }
            : task))
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [summaries, detailIds, detailKey])
    const [now, setNow] = useState(() => Date.now())
    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 60_000)
        return () => window.clearInterval(timer)
    }, [])
    const model = useMemo(() => buildWorkbench({ sessions, employees, tasks, now }), [sessions, employees, tasks, now])
    const employeesById = useMemo(() => new Map(employees.map((employee) => [employee.id, employee])), [employees])
    const isLoading = sessionsLoading || employeesLoading || tasksLoading
    return useMemo(
        () => ({ api, t, model, employees, employeesById, sessions, tasks, now, isLoading }),
        [api, t, model, employees, employeesById, sessions, tasks, now, isLoading]
    )
}

export type WorkbenchData = ReturnType<typeof useWorkbenchData>

/** "4 件需要你 · 6 件进行中 · 已完成 3 件" under the page title. */
export function WorkbenchSubtitle(props: { model: WorkbenchModel }) {
    const { t } = useTranslation()
    const count = (state: WorkState) => props.model.items.filter((item) => item.state === state).length
    const need = count('need')
    return (
        <span className="inline-flex min-w-0 items-center gap-1">
            {need > 0 ? <StatusText tone="caution">{t('workbench.summary.need', { n: need })}</StatusText> : <span>{t('workbench.summary.none')}</span>}
            <span className="truncate">{t('workbench.summary.rest', { running: count('running'), done: count('done') })}</span>
        </span>
    )
}

function rowStatus(item: WorkItem, t: Translate): ReactNode {
    if (item.state === 'need') return <StatusText tone="caution">{t('workbench.status.need')}</StatusText>
    if (item.state === 'done') return <StatusText tone="positive">{t('workbench.status.done')}</StatusText>
    if (item.state === 'running') {
        return item.thinking ? (
            <span className="inline-flex shrink-0 items-center text-[var(--social-fg)]">
                {t('workbench.status.thinking')}
                <span className="typing-dots ml-1 inline-flex items-center" aria-hidden="true"><span /><span /><span /></span>
            </span>
        ) : <span className="shrink-0">{t('workbench.status.running')}</span>
    }
    return <span className="shrink-0">{t('workbench.status.queued')}</span>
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
}

function subtitleOf(item: WorkItem, employees: Map<string, Employee>, t: Translate): string {
    const work = itemWork(item, t)
    return `${ownerName(item.ownerId, employees, t)}${item.clone && item.kind !== 'clone' ? ` › ${t('workbench.clone')}` : ''}${work ? ` · ${work}` : ''}`
}

function DecisionButtons(props: { item: WorkItem; block?: boolean; ctx: Pick<ListContext, 'onAnswer' | 'onOpen' | 'answering'> }) {
    const { t } = useTranslation()
    const options = props.item.decision?.options ?? []
    if (options.length === 0) return null
    const busy = props.ctx.answering === props.item.id
    const size = props.block ? 'default' : 'sm'
    // More than two options, or labels too long for a row button, are picked in the detail.
    if (!props.block && (options.length > 2 || options.some((label) => label.length > 12))) {
        return <Button size={size} onClick={() => props.ctx.onOpen(props.item)}>{t('workbench.pick', { n: options.length })}</Button>
    }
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
    const inlineButtons = !ctx.isMobile && item.kind === 'decision'
    const employee = item.ownerId ? ctx.data.employeesById.get(item.ownerId) ?? null : null
    return (
        <div>
            <FeedRow
                avatar={props.avatar ? <EmployeeFace employee={employee} size={44} live={item.state === 'running' && item.thinking} muted={item.state === 'done'} /> : undefined}
                title={itemTitle(item, ctx.data.t)}
                aside={formatRelativeTime(item.at, ctx.data.t) ?? undefined}
                status={ctx.filter === 'all' ? rowStatus(item, ctx.data.t) : undefined}
                subtitle={subtitleOf(item, ctx.data.employeesById, ctx.data.t)}
                onClick={() => ctx.onOpen(item)}
                aria-current={ctx.selectedId === item.id ? 'page' : undefined}
                className={cn(ctx.selectedId === item.id && 'bg-[var(--social-selected)]', !props.avatar && 'pl-[60px] lg:pl-[52px]')}
            />
            {inlineButtons ? (
                <div className={cn('-mt-1 pb-2 pr-4', props.avatar ? 'pl-[76px]' : 'pl-[60px]')}>
                    <DecisionButtons item={item} ctx={ctx} />
                </div>
            ) : null}
        </div>
    )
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

/** "需要你" and a picked owner: one flat list. */
function FlatList(props: { items: WorkItem[]; ctx: ListContext }) {
    return (
        <div className="pb-6">
            {props.items.map((item) => <ItemRow key={item.id} item={item} avatar ctx={props.ctx} />)}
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
                            className="social-pressable sticky top-0 z-10 flex min-h-11 w-full items-center gap-3 bg-[var(--social-canvas)] px-5 py-2 text-left"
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
    isMobile: boolean
    selectedId: string | null
    onOpen: (item: WorkItem) => void
}) {
    const { data, filter, owner } = props
    const { api } = data
    const { answerDecision } = useTaskActions(api)
    const [answering, setAnswering] = useState<string | null>(null)
    const chipRowRef = useRef<HTMLDivElement>(null)
    const chipScrolled = useRef(false)

    // Keep the picked chip in view: centre it in the row (instant on first paint, smooth after).
    useLayoutEffect(() => {
        const row = chipRowRef.current
        const chip = row?.querySelector<HTMLElement>(`[data-chip="${filter}"]`)
        if (!row || !chip) return
        const left = chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2
        row.scrollTo({ left: Math.max(0, left), behavior: chipScrolled.current ? 'smooth' : 'auto' })
        chipScrolled.current = true
    }, [filter, owner, props.isMobile])

    const scoped = useMemo(() => data.model.items.filter((item) => !owner || item.ownerId === owner.ownerId), [data.model.items, owner])
    const counts = useMemo(() => {
        const count = (state: WorkState) => scoped.filter((item) => item.state === state).length
        return { need: count('need'), queued: count('queued'), running: count('running'), done: count('done'), all: scoped.length }
    }, [scoped])
    const visible = useMemo(() => sortItems(scoped.filter((item) => filter === 'all' || item.state === filter), filter), [scoped, filter])

    const onAnswer = (item: WorkItem, label: string) => {
        if (!item.decision) return
        setAnswering(item.id)
        void answerDecision(item.decision.taskId, item.decision.decisionId, label).finally(() => setAnswering(null))
    }
    const ctx: ListContext = { data, filter, owner, isMobile: props.isMobile, selectedId: props.selectedId, onOpen: props.onOpen, onAnswer, answering }

    return (
        <>
            <ScrollRow ref={chipRowRef} role="toolbar" aria-label={data.t('workbench.filter.label')} className="gap-2 overscroll-x-none px-5 pb-3 pt-1">
                {owner ? (
                    <Chip selected onClick={() => props.onOwner(null)} aria-label={data.t('workbench.owner.clear', { name: ownerName(owner.ownerId, data.employeesById, data.t) })}>
                        <span className="inline-flex max-w-[200px] items-center gap-1">
                            <FitText kind="label" lines={1} text={ownerName(owner.ownerId, data.employeesById, data.t)} />
                            <CloseIcon className="h-3.5 w-3.5 shrink-0" />
                        </span>
                    </Chip>
                ) : null}
                {FILTERS.map((key) => (
                    <Chip key={key} data-chip={key} selected={filter === key} onClick={() => props.onFilter(key)}>
                        <span className="inline-flex items-center gap-1.5">
                            {key === 'need' && counts.need > 0 ? <CautionIcon className="h-3.5 w-3.5" /> : null}
                            {data.t(`workbench.filter.${key}`)}
                            {key === 'need' ? (
                                <CountBadge count={counts.need} className="ring-0" />
                            ) : (
                                <span className={filter === key ? '' : 'text-[var(--social-fg-muted)]'}>{counts[key]}</span>
                            )}
                        </span>
                    </Chip>
                ))}
            </ScrollRow>
            {data.isLoading && data.model.items.length === 0 ? (
                <div className="px-6 py-16 text-center text-footnote text-[var(--social-fg-muted)]">{data.t('mobile.feed.loading')}</div>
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
                            <FitText kind="preview" lines={1} text={[itemWork(item, data.t), formatRelativeTime(item.at, data.t)].filter(Boolean).join(' · ')} className="text-footnote text-[var(--social-fg-muted)]" />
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
