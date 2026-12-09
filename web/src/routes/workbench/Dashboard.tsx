import { FitLine } from '@/components/ui/FitText'
import { useMemo, useState, type ReactNode } from 'react'
import { formatRelativeTime } from '@/components/SessionList'
import { Button } from '@/components/ui/button'
import { CountBadge } from '@/components/ui/badge'
import { FitText } from '@/components/ui/FitText'
import { StatusText } from '@/components/ui/StatusText'
import { ViewTabs } from '@/components/ui/ViewTabs'
import { cn } from '@/lib/utils'
import { DAY, doneMedianMinutes, phaseKey, employeeStats, startOfDay, weekCounts, type WorkItem, type WorkState } from './model'
import { EmployeeFace, NeedText, ownerName, type Translate } from './parts'
import { itemTitle, itemWork, type WorkbenchData } from './Workbench'

const CARD = 'rounded-tile bg-[var(--social-surface)] p-4'

export function formatMinutes(minutes: number, t: Translate): string {
    if (minutes < 60) return t('workbench.time.minutes', { n: Math.max(0, Math.round(minutes)) })
    if (minutes >= 48 * 60) return t('workbench.time.days', { n: Math.round(minutes / 1440) })
    const hours = Math.floor(minutes / 60)
    const rest = Math.round(minutes % 60)
    return rest ? t('workbench.time.hoursMinutes', { h: hours, m: rest }) : t('workbench.time.hours', { n: hours })
}

function Section(props: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
    return (
        <section className={cn('mt-6', props.className)}>
            <div className="mb-2 flex items-baseline justify-between gap-3 px-1">
                {/* Wraps, never cut: a title can carry counts (W5). */}
                <h2 className="min-w-0 text-footnote tabular-nums text-[var(--social-fg-muted)]">{props.title}</h2>
                {props.aside ? <span className="text-caption text-[var(--social-fg-subtle)]">{props.aside}</span> : null}
            </div>
            {props.children}
        </section>
    )
}

function Tile(props: { label: ReactNode; value: ReactNode; note?: ReactNode; onClick?: () => void }) {
    const body = (
        <>
            <div className="text-footnote text-[var(--social-fg-muted)]">{props.label}</div>
            <div className="mt-1 text-title font-semibold tabular-nums text-[var(--social-fg)]">{props.value}</div>
            {props.note ? <div className="mt-0.5 text-caption text-[var(--social-fg-subtle)]">{props.note}</div> : null}
        </>
    )
    return props.onClick
        ? <button type="button" onClick={props.onClick} className={cn(CARD, 'social-pressable text-left')}>{body}</button>
        : <div className={CARD}>{body}</div>
}

type DashboardProps = {
    data: WorkbenchData
    onFilter: (state: WorkState) => void
    onOpen: (item: WorkItem) => void
    onOwner: (ownerId: string | null) => void
    compact?: boolean
}
type DashTab = 'today' | 'time'

/**
 * The workbench overview: today (counts, waiting, load, 7 days) and how long work runs.
 * Desktop: the whole width under the "概览" chip (W8). Phone: one column under the same chip.
 */
export function Dashboard(props: DashboardProps) {
    const { t } = props.data
    const [tab, setTab] = useState<DashTab>('today')
    return (
        <div className={props.compact ? 'mx-auto max-w-content px-4 pb-8 pt-2' : 'px-5 pb-10 pt-2'}>
            <ViewTabs
                label={t('workbench.view.overview')}
                value={tab}
                onChange={setTab}
                className="mb-4"
                options={[
                    { value: 'today', label: t('workbench.dash.today') },
                    { value: 'time', label: t('workbench.dash.time') }
                ]}
            />
            {tab === 'today' ? <TodayTab {...props} /> : <TimeTab {...props} />}
        </div>
    )
}

function TodayTab(props: DashboardProps) {
    const { model, now, employeesById, t } = props.data
    const fm = (minutes: number) => formatMinutes(minutes, t)
    const count = (state: WorkState) => model.items.filter((item) => item.state === state).length
    const need = count('need')
    const tiles: Array<{ state: WorkState; label: ReactNode; value: number }> = [
        { state: 'need', label: need > 0 ? <NeedText>{t('workbench.filter.need')}</NeedText> : t('workbench.filter.need'), value: need },
        { state: 'running', label: t('workbench.filter.running'), value: count('running') },
        { state: 'done', label: t('workbench.filter.done'), value: count('done') }
    ]
    const waiting = model.items.filter((item) => item.state === 'need')
    const waits = waiting.map((item) => (now - item.at) / 60_000)
    const average = waits.length ? waits.reduce((sum, value) => sum + value, 0) / waits.length : 0
    const longest = waiting.reduce<WorkItem | null>((top, item) => (!top || item.at < top.at ? item : top), null)

    const counts = (
        <div className="grid grid-cols-3 gap-2">
            {tiles.map((tile) => <Tile key={tile.state} label={tile.label} value={tile.value} onClick={() => props.onFilter(tile.state)} />)}
        </div>
    )
    // Average wait above the longest wait: the card is one column on the phone and one of three on the desktop.
    const waitingCards = (
        <div className="grid gap-2">
            <div className={CARD}>
                <div className="text-footnote text-[var(--social-fg-muted)]">{t('workbench.dash.avgWait')}</div>
                <div className="mt-1 text-title font-semibold tabular-nums text-[var(--social-fg)]">{waits.length ? fm(average) : '—'}</div>
            </div>
            <div className={cn(CARD, 'flex items-center gap-3')}>
                {longest ? (
                    <>
                        <div className="min-w-0 flex-1">
                            <div className="text-footnote text-[var(--social-fg-muted)]">{t('workbench.dash.longest', { time: fm((now - longest.at) / 60_000) })}</div>
                            <FitText kind="title" lines={1} text={itemTitle(longest, t)} className="mt-1 text-body font-semibold text-[var(--social-fg)]" />
                            <div className="text-footnote text-[var(--social-fg-muted)]">{ownerName(longest.ownerId, employeesById, t)}</div>
                        </div>
                        <Button size="sm" onClick={() => props.onOpen(longest)}>{t('workbench.dash.handle')}</Button>
                    </>
                ) : (
                    <StatusText tone="positive" className="text-body">{t('workbench.summary.none')}</StatusText>
                )}
            </div>
        </div>
    )

    if (props.compact) {
        // Phone: one column.
        return (
            <div>
                {counts}
                <Section title={t('workbench.dash.waiting')}>{waitingCards}</Section>
                <Section title={t('workbench.dash.load')} aside={t('workbench.dash.staff', { n: props.data.employees.length })}>
                    <Load {...props} />
                </Section>
                <Week data={props.data} />
            </div>
        )
    }

    // Desktop, full width (W8): counts, "需要你" and the week side by side (2 columns at 1280, 3 from 1728), then
    // the staff load as one wide table.
    return (
        <div>
            <div className="grid grid-cols-2 items-start gap-x-4 min-[1728px]:grid-cols-3">
                <Section title={t('workbench.dash.now')} className="col-span-2 mt-0 min-[1728px]:col-span-1">{counts}</Section>
                <Section title={t('workbench.dash.waiting')} className="mt-6 min-[1728px]:mt-0">{waitingCards}</Section>
                <Week data={props.data} className="mt-6 min-[1728px]:mt-0" />
            </div>
            <Section title={t('workbench.dash.load')} aside={t('workbench.dash.staff', { n: props.data.employees.length })}>
                <LoadTable {...props} />
            </Section>
        </div>
    )
}

/** Phone: one row per owner: work in hand as a bar, questions waiting (caution count) and live clones. Scrolls when long. */
function Load(props: DashboardProps) {
    const { model, employeesById, t } = props.data
    const rows = loadRows(props)
    const max = Math.max(1, ...rows.map((row) => row.stats.inHand))
    return (
        <div className={cn(CARD, 'max-h-[352px] overflow-y-auto py-2 [--ring-gap:var(--social-surface)]')}>
            {rows.map(({ ownerId, stats }) => (
                <button key={ownerId ?? '__none'} type="button" onClick={() => props.onOwner(ownerId)} className="social-pressable flex min-h-[68px] w-full items-center gap-3 rounded-control py-2 text-left">
                    <EmployeeFace employee={ownerId ? employeesById.get(ownerId) ?? null : null} size={44} live={stats.clonesRunning > 0 || model.items.some((item) => item.ownerId === ownerId && item.thinking)} muted={stats.inHand === 0} />
                    <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                            <FitText kind="label" lines={1} text={ownerName(ownerId, employeesById, t)} className="min-w-0 flex-1 text-body text-[var(--social-fg)]" />
                            {stats.need > 0 ? (
                                <span className="inline-flex shrink-0 items-center gap-1 text-caption text-[var(--social-fg-muted)]">{t('workbench.dash.waitingCount')} <CountBadge count={stats.need} className="ring-0" /></span>
                            ) : null}
                            <span className="shrink-0 text-footnote tabular-nums text-[var(--social-fg-muted)]">{t('workbench.dash.inHand', { n: stats.inHand })}</span>
                        </div>
                        <div className="mt-1.5 flex items-center gap-3">
                            <div className="h-1.5 min-w-0 flex-1 rounded-full bg-[var(--social-muted)]" title={t('workbench.dash.inHand', { n: stats.inHand })}>
                                {stats.inHand > 0 ? <div className="h-full rounded-full bg-[var(--social-fg)]" style={{ width: `${(stats.inHand / max) * 100}%` }} /> : null}
                            </div>
                            {stats.clones > 0 ? (
                                <span className="shrink-0 text-caption tabular-nums text-[var(--social-fg-muted)]">{t('workbench.dash.clones', { thinking: stats.clonesRunning, n: stats.clones })}</span>
                            ) : null}
                        </div>
                    </div>
                </button>
            ))}
        </div>
    )
}

/** Who to list in the load: every employee, then "unassigned" when some work has no owner; most waiting first. */
function loadRows(props: DashboardProps) {
    const { model, employees } = props.data
    const owners: Array<string | null> = [...employees.map((employee) => employee.id), ...(model.items.some((item) => item.ownerId === null) ? [null] : [])]
    return owners.map((ownerId) => ({ ownerId, stats: employeeStats(ownerId, model) }))
        .sort((a, b) => b.stats.need - a.stats.need || b.stats.inHand - a.stats.inHand)
}

const TABLE_COLUMNS = 'grid grid-cols-[44px_minmax(140px,1.6fr)_repeat(3,minmax(88px,0.7fr))_minmax(96px,0.8fr)_minmax(140px,1.4fr)] items-center gap-x-4 px-4'

/**
 * Desktop staff load (W8): one wide table, one 68-high row per employee. A row opens the workbench filtered to that
 * employee.
 */
function LoadTable(props: DashboardProps) {
    const { model, employeesById, t } = props.data
    const rows = loadRows(props)
    const max = Math.max(1, ...rows.map((row) => row.stats.inHand))
    const lastAt = (ownerId: string | null) => {
        const times = model.items.filter((item) => item.ownerId === ownerId).map((item) => item.at)
        const employee = ownerId ? employeesById.get(ownerId) : undefined
        if (employee) times.push(employee.updatedAt)
        return times.length ? Math.max(...times) : null
    }
    const head = 'text-caption text-[var(--social-fg-muted)]'
    return (
        <div className={cn(CARD, 'overflow-x-auto px-0 py-1 [--ring-gap:var(--social-surface)]')}>
            <div className={cn(TABLE_COLUMNS, 'h-9 min-w-[760px]')} aria-hidden="true">
                <span />
                <span className={head}>{t('workbench.table.name')}</span>
                <span className={cn(head, 'text-right')}>{t('workbench.table.need')}</span>
                <span className={cn(head, 'text-right')}>{t('workbench.table.running')}</span>
                <span className={cn(head, 'text-right')}>{t('workbench.table.clones')}</span>
                <span className={cn(head, 'text-right')}>{t('workbench.table.last')}</span>
                <span className={head}>{t('workbench.table.load')}</span>
            </div>
            {rows.map(({ ownerId, stats }) => {
                const last = lastAt(ownerId)
                const name = ownerName(ownerId, employeesById, t)
                return (
                    <button
                        key={ownerId ?? '__none'}
                        type="button"
                        onClick={() => props.onOwner(ownerId)}
                        aria-label={t('workbench.table.rowLabel', { name, need: stats.need, running: stats.running, clones: stats.clones })}
                        className={cn(TABLE_COLUMNS, 'social-pressable h-[68px] w-full min-w-[760px] border-t border-[var(--social-border)] text-left')}
                    >
                        <EmployeeFace employee={ownerId ? employeesById.get(ownerId) ?? null : null} size={44} live={stats.clonesRunning > 0 || model.items.some((item) => item.ownerId === ownerId && item.thinking)} muted={stats.inHand === 0} />
                        <FitText kind="label" lines={1} text={name} className="min-w-0 text-body font-semibold text-[var(--social-fg)]" />
                        <span className="flex justify-end">
                            {stats.need > 0
                                ? <CountBadge count={stats.need} className="ring-0" />
                                : <span className="text-body tabular-nums text-[var(--social-fg-subtle)]">0</span>}
                        </span>
                        <span className={cn('text-right text-body tabular-nums', stats.running > 0 ? 'text-[var(--social-fg)]' : 'text-[var(--social-fg-subtle)]')}>{stats.running}</span>
                        <span className={cn('text-right text-body tabular-nums', stats.clones > 0 ? 'text-[var(--social-fg)]' : 'text-[var(--social-fg-subtle)]')}>{stats.clones}</span>
                        <span className="whitespace-nowrap text-right text-footnote tabular-nums text-[var(--social-fg-muted)]">{last === null ? '—' : formatRelativeTime(last, t) ?? '—'}</span>
                        <span className="flex min-w-0 items-center gap-3" title={t('workbench.dash.inHand', { n: stats.inHand })}>
                            <span className="h-1.5 min-w-0 flex-1 rounded-full bg-[var(--social-muted)]">
                                {stats.inHand > 0 ? <span className="block h-full rounded-full bg-[var(--social-fg)]" style={{ width: `${(stats.inHand / max) * 100}%` }} /> : null}
                            </span>
                            <span className="w-6 shrink-0 text-right text-footnote tabular-nums text-[var(--social-fg-muted)]">{stats.inHand}</span>
                        </span>
                    </button>
                )
            })}
        </div>
    )
}

/**
 * Last 7 days, handed out vs finished: paired bars on one axis. Two neutral inks (counts, not states), a legend,
 * labels on today only, a tooltip on hover, and a table for screen readers.
 */
function Week(props: { data: WorkbenchData; className?: string }) {
    const { sessions, tasks, now, t } = props.data
    const [hover, setHover] = useState<number | null>(null)
    const week = useMemo(() => weekCounts({ sessions, tasks, now }), [sessions, tasks, now])
    const label = (start: number, index: number) => (index === week.length - 1 ? t('workbench.dash.today') : `${new Date(start).getMonth() + 1}/${new Date(start).getDate()}`)
    const max = Math.max(1, ...week.map((day) => Math.max(day.added, day.done)))
    const height = 148
    const today = week.length - 1
    const bar = (value: number, fill: string, showLabel: boolean) => (
        <div className="relative flex w-3 flex-col justify-end" style={{ height }}>
            {showLabel ? <span className="absolute inset-x-[-8px] text-center text-caption tabular-nums text-[var(--social-fg)]" style={{ bottom: (value / max) * height + 2 }}>{value}</span> : null}
            <div className="w-full rounded-t-full" style={{ height: Math.max(2, (value / max) * height), background: fill }} />
        </div>
    )
    // The totals sit in the card title (W5); the legend keeps only the two swatches and their words.
    const title = t('workbench.dash.weekTitle', { added: week.reduce((s, d) => s + d.added, 0), done: week.reduce((s, d) => s + d.done, 0) })
    return (
        <Section title={title} className={props.className}>
            <div className={CARD}>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-[var(--social-fg-muted)]">
                    <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--social-fg-subtle)]" />{t('workbench.dash.added')}</span>
                    <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--social-fg)]" />{t('workbench.dash.finished')}</span>
                </div>
                <div className="relative mt-5 flex items-end justify-between border-b border-[var(--social-border)] px-1" aria-hidden="true">
                    {week.map((day, index) => (
                        <div
                            key={day.start}
                            className="relative flex flex-1 justify-center gap-[2px] rounded-t-chip pt-4 hover:bg-[var(--social-hover)]"
                            onMouseEnter={() => setHover(index)}
                            onMouseLeave={() => setHover(null)}
                        >
                            {bar(day.added, 'var(--social-fg-subtle)', index === today)}
                            {bar(day.done, 'var(--social-fg)', index === today)}
                            {hover === index ? (
                                <div className="social-float-card absolute bottom-full z-10 mb-1 whitespace-nowrap rounded-control px-3 py-2 text-caption text-[var(--social-fg)]">
                                    {t('workbench.dash.dayTip', { day: label(day.start, index), added: day.added, done: day.done })}
                                </div>
                            ) : null}
                        </div>
                    ))}
                </div>
                <div className="mt-1.5 flex justify-between px-1" aria-hidden="true">
                    {week.map((day, index) => (
                        <span key={day.start} className={cn('flex-1 text-center text-caption tabular-nums', index === today ? 'text-[var(--social-fg)]' : 'text-[var(--social-fg-subtle)]')}>{label(day.start, index)}</span>
                    ))}
                </div>
                <table className="sr-only">
                    <caption>{t('workbench.dash.caption')}</caption>
                    <thead><tr><th>{t('workbench.dash.date')}</th><th>{t('workbench.dash.added')}</th><th>{t('workbench.dash.finished')}</th></tr></thead>
                    <tbody>{week.map((day, index) => <tr key={day.start}><td>{label(day.start, index)}</td><td>{day.added}</td><td>{day.done}</td></tr>)}</tbody>
                </table>
            </div>
        </Section>
    )
}

/**
 * How long work runs: the longest first, a bar against the longest, stuck (observer signal) as caution. There is no
 * estimate field in the real data, so there is no estimate tick and no "over estimate" count.
 */
function TimeTab(props: DashboardProps) {
    const { model, now, tasks, employeesById, t } = props.data
    const fm = (minutes: number) => formatMinutes(minutes, t)
    const elapsed = (item: WorkItem) => (now - item.at) / 60_000
    const running = model.items.filter((item) => item.state === 'running').sort((a, b) => a.at - b.at)
    const avg = running.length ? running.reduce((sum, item) => sum + elapsed(item), 0) / running.length : 0
    const stuck = running.filter((item) => item.stuckAt !== null).length
    const today = startOfDay(now)
    const medianToday = doneMedianMinutes(tasks, today, today + DAY)
    const medianWeek = doneMedianMinutes(tasks, today - 7 * DAY, today)
    const max = Math.max(1, ...running.map(elapsed))
    const list = (group: WorkItem[]) => (
        <div className={cn(CARD, 'py-1')}>
            {group.length === 0 ? <div className="py-3 text-footnote text-[var(--social-fg-muted)]">{t('workbench.dash.none')}</div> : null}
            {group.map((item) => (
                <button key={item.id} type="button" onClick={() => props.onOpen(item)} className="social-pressable block w-full rounded-control py-3 text-left">
                    <div className="flex items-baseline gap-2">
                        <FitText kind="label" lines={1} text={itemTitle(item, t)} className="min-w-0 flex-1 text-body text-[var(--social-fg)]" />
                        <span className="shrink-0 text-footnote tabular-nums text-[var(--social-fg)]">{fm(elapsed(item))}</span>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-caption text-[var(--social-fg-muted)]">
                        <FitLine text={`${ownerName(item.ownerId, employeesById, t)} · ${item.phase ? t(phaseKey(item.phase)) : itemWork(item, t)}`} />
                        {item.stuckAt !== null ? <span className="ml-auto shrink-0"><StatusText tone="caution">{t('workbench.dash.stuckFor', { time: fm((now - item.stuckAt) / 60_000) })}</StatusText></span> : null}
                    </div>
                    <div className="relative mt-2 h-1.5 rounded-full bg-[var(--social-muted)]" title={t('workbench.dash.elapsed', { time: fm(elapsed(item)) })}>
                        <div className="h-full rounded-full" style={{ width: `${(elapsed(item) / max) * 100}%`, background: item.stuckAt !== null ? 'var(--social-warning)' : 'var(--social-fg)' }} />
                    </div>
                </button>
            ))}
        </div>
    )
    return (
        <div>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                <Tile label={t('workbench.dash.avgRunning')} value={fm(avg)} note={t('workbench.dash.items', { n: running.length })} />
                <Tile label={stuck > 0 ? <StatusText tone="caution">{t('workbench.dash.stuck')}</StatusText> : t('workbench.dash.stuck')} value={stuck} note={t('workbench.dash.stuckNote')} />
                <Tile label={t('workbench.dash.medianToday')} value={medianToday === null ? '—' : fm(medianToday)} note={t('workbench.dash.medianTodayNote')} />
                <Tile label={t('workbench.dash.medianWeek')} value={medianWeek === null ? '—' : fm(medianWeek)} note={t('workbench.dash.medianWeekNote')} />
            </div>
            <Section title={t('workbench.dash.runningList')}>{list(running)}</Section>
        </div>
    )
}
