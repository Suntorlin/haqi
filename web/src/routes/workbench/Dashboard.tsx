import { FitLine } from '@/components/ui/FitText'
import { useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { formatRelativeTime } from '@/components/SessionList'
import { ChevronRightIcon } from '@/components/mobile/icons'
import { Badge } from '@/components/ui/badge'
import { useTranslation } from '@/lib/use-translation'
import type { Employee, EmployeeOverviewRow } from '@/types/api'
import { Button } from '@/components/ui/button'
import { CountBadge } from '@/components/ui/badge'
import { FitText } from '@/components/ui/FitText'
import { StatusText } from '@/components/ui/StatusText'
import { ViewTabs } from '@/components/ui/ViewTabs'
import { cn } from '@/lib/utils'
import { employeeIsOffline } from '@/lib/employee-fold'
import { DAY, doneMedianMinutes, phaseKey, employeeStats, startOfDay, weekCounts, type EmployeeStats, type WorkItem, type WorkState } from './model'
import { CautionDot, EmployeeFace, NeedText, ownerName, type Translate } from './parts'
import { itemTitle, itemWork, type WorkbenchData } from './Workbench'

const CARD = 'rounded-tile bg-[var(--social-surface)] p-4'

export function formatMinutes(minutes: number, t: Translate): string {
    if (minutes < 60) return t('workbench.time.minutes', { n: Math.max(0, Math.round(minutes)) })
    if (minutes >= 48 * 60) return t('workbench.time.days', { n: Math.round(minutes / 1440) })
    const hours = Math.floor(minutes / 60)
    const rest = Math.round(minutes % 60)
    return rest ? t('workbench.time.hoursMinutes', { h: hours, m: rest }) : t('workbench.time.hours', { n: hours })
}

/** Phone: "11 位员工 ›" opens the staff page; the card above shows the first rows only. */
function StaffLink(props: { n: number; t: Translate }) {
    const navigate = useNavigate()
    return (
        <button type="button" onClick={() => void navigate({ to: '/employees' })} className="-my-3 inline-flex min-h-11 items-center gap-0.5 text-caption text-[var(--social-fg-muted)]">
            {props.t('workbench.dash.staff', { n: props.n })}
            <ChevronRightIcon className="h-3.5 w-3.5" />
        </button>
    )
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
        ? <button type="button" onClick={props.onClick} className={cn(CARD, 'social-pressable flex flex-col justify-start text-left')}>{body}</button>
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
    const idle = count('idle')
    const tiles: Array<{ state: WorkState; label: ReactNode; value: number; note?: ReactNode }> = [
        { state: 'need', label: need > 0 ? <NeedText>{t('workbench.filter.need')}</NeedText> : t('workbench.filter.need'), value: need },
        // Idle clones are not in progress and not load; the note says they are there, so the tiles add up to 全部.
        { state: 'running', label: t('workbench.filter.running'), value: count('running'), note: idle > 0 ? t('workbench.dash.idleNote', { n: idle }) : undefined },
        { state: 'done', label: t('workbench.filter.done'), value: count('done') }
    ]
    const waiting = model.items.filter((item) => item.state === 'need')
    const waits = waiting.map((item) => (now - item.at) / 60_000)
    const average = waits.length ? waits.reduce((sum, value) => sum + value, 0) / waits.length : 0
    const longest = waiting.reduce<WorkItem | null>((top, item) => (!top || item.at < top.at ? item : top), null)
    // Retired staff are not in the load, so they are not counted either.
    const staffShown = loadRows(props.data).filter((row) => row.ownerId !== null).length

    const counts = (
        <div className="grid grid-cols-3 gap-2">
            {tiles.map((tile) => <Tile key={tile.state} label={tile.label} value={tile.value} note={tile.note} onClick={() => props.onFilter(tile.state)} />)}
        </div>
    )
    // Average wait above the longest wait: the card is one column on the phone and one of three on the desktop.
    const waitingCards = (fill?: boolean) => (
        // Desktop: the longest-wait card fills what is left, so the column ends level with the week.
        <div className={cn('grid gap-2', fill && 'flex-1 grid-rows-[auto_1fr]')}>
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
                <Section title={t('workbench.dash.waiting')}>{waitingCards()}</Section>
                <Section title={t('workbench.dash.load')} aside={<StaffLink n={staffShown} t={t} />}>
                    <Load {...props} />
                </Section>
                <Week data={props.data} />
                <MemorySection data={props.data} />
            </div>
        )
    }

    // Desktop, full width (W8): two equal-height columns on top, then the staff load as one wide table.
    return (
        <div>
            {/* Left: the three counts over 平均等了 / 最久没回; right: the week. Both columns stretch to one height. */}
            <div className="grid grid-cols-2 items-stretch gap-x-4">
                <div className="flex flex-col">
                    <Section title={t('workbench.dash.now')} className="mt-0">{counts}</Section>
                    <Section title={t('workbench.dash.waiting')} className="mt-4 flex flex-1 flex-col">{waitingCards(true)}</Section>
                </div>
                <Week data={props.data} className="mt-0 flex flex-col" stretch />
            </div>
            <Section title={t('workbench.dash.load')} aside={t('workbench.dash.staff', { n: staffShown })}>
                <LoadTable {...props} />
            </Section>
            <MemorySection data={props.data} />
        </div>
    )
}

type LoadRow = {
    ownerId: string | null
    employee: Employee | null
    stats: EmployeeStats
    /** Inbox, issues and memories from GET /api/employees/overview; null on an older hub or for unassigned work. */
    overview: EmployeeOverviewRow | null
    /** The later of the last run-log line and the last change of the employee's work; null when neither exists. */
    lastAt: number | null
    paused: boolean
}

/**
 * Who the load lists: every employee but the retired ones, then "unassigned" when some work has no owner, then the
 * paused employees. Most "needs you" first; on a tie, the one quiet the longest first.
 */
export function loadRows(data: Pick<WorkbenchData, 'model' | 'employees' | 'overviewById'>): LoadRow[] {
    const { model, employees, overviewById } = data
    const statusOf = (employee: Employee) => overviewById.get(employee.id)?.status ?? employee.status
    const lastAt = (ownerId: string | null) => {
        const times = model.items.filter((item) => item.ownerId === ownerId).map((item) => item.at)
        const log = ownerId ? overviewById.get(ownerId)?.lastLogAt ?? null : null
        if (log !== null) times.push(log)
        return times.length ? Math.max(...times) : null
    }
    const row = (ownerId: string | null, employee: Employee | null): LoadRow => ({
        ownerId,
        employee,
        stats: employeeStats(ownerId, model),
        overview: ownerId ? overviewById.get(ownerId) ?? null : null,
        lastAt: lastAt(ownerId),
        paused: employee ? statusOf(employee) === 'paused' : false
    })
    const order = (a: LoadRow, b: LoadRow) =>
        b.stats.need - a.stats.need || b.stats.running - a.stats.running || b.stats.clones - a.stats.clones || (b.lastAt ?? 0) - (a.lastAt ?? 0)
    const shown = employees.filter((employee) => statusOf(employee) !== 'retired').map((employee) => row(employee.id, employee))
    const unassigned = model.items.some((item) => item.ownerId === null) ? [row(null, null)] : []
    return [...shown.filter((r) => !r.paused).sort(order), ...unassigned, ...shown.filter((r) => r.paused).sort(order)]
}

/** What a count cell says: the number, or "—" for 0 and for no value (overview spec: never a bare 0). */
export function countText(n: number | null | undefined): string {
    return n && n > 0 ? String(n) : '—'
}

/**
 * Whether an employee's orb is desaturated: the shared rule (lib/employee-fold employeeIsOffline). Offline when not on
 * duty, or when no session under its name is live (main session, clones, tasks, any other). The staff page uses the
 * same rule, so an employee never shows grey in one place and in colour in the next.
 */
export function employeeOffline(employeeId: string, data: Pick<WorkbenchData, 'employeesById' | 'overviewById' | 'sessions' | 'model'>): boolean {
    const employee = data.employeesById.get(employeeId)
    const status = data.overviewById.get(employeeId)?.status ?? employee?.status
    if (status === 'active' && (data.model.liveClones.get(employeeId)?.length ?? 0) > 0) return false
    return employeeIsOffline({ id: employeeId, mainSessionId: employee?.mainSessionId ?? null }, data.sessions, status)
}

/** A count cell: the number in the primary ink, or "—" in the tertiary ink (--social-fg-subtle). */
export function Count(props: { n: number | null | undefined; className?: string }) {
    const text = countText(props.n)
    return (
        <span className={cn(text === '—' ? 'text-[var(--social-fg-subtle)]' : 'tabular-nums text-[var(--social-fg)]', props.className)}>
            {text}
        </span>
    )
}

/** "Needs you": the caution dot and the number, no filled cell; "—" for 0. */
function NeedCount(props: { n: number }) {
    if (props.n <= 0) return <Count n={0} />
    return (
        <span className="inline-flex items-center gap-1.5">
            <CautionDot />
            <span className="tabular-nums text-[var(--social-fg)]">{props.n}</span>
        </span>
    )
}

function PausedTag() {
    const { t } = useTranslation()
    return <Badge className="shrink-0">{t('employees.status.paused')}</Badge>
}

function LoadBar(props: { n: number; max: number; label: string }) {
    return (
        <span className="flex min-w-0 items-center gap-3" title={props.label}>
            <span className="h-1.5 min-w-0 flex-1 rounded-full bg-[var(--social-muted)]">
                {props.n > 0 ? <span className="block h-full rounded-full bg-[var(--social-fg)]" style={{ width: `${(props.n / props.max) * 100}%` }} /> : null}
            </span>
            <span className="w-6 shrink-0 text-right text-footnote"><Count n={props.n} /></span>
        </span>
    )
}

/** Phone: one row per owner: work in hand as a bar, "needs you", live clones. Scrolls when long. */
function Load(props: DashboardProps) {
    const { model, employeesById, t } = props.data
    const rows = loadRows(props.data)
    const max = Math.max(1, ...rows.map((row) => row.stats.inHand))
    // Phone (12-09 review): every row is two lines. Line 1: name + the "needs you" count (caution dot + number only,
    // so the name is not cut). Line 2: load bar + 负载 N (0 → —) + 分身 N (left out when 0).
    return (
        <div className={cn(CARD, 'max-h-[352px] overflow-y-auto py-2 [--ring-gap:var(--social-surface)]')}>
            {rows.map(({ ownerId, stats, paused }) => (
                <button key={ownerId ?? '__none'} type="button" onClick={() => props.onOwner(ownerId)} className="social-pressable flex min-h-[68px] w-full items-center gap-3 rounded-control py-2 text-left">
                    <EmployeeFace employee={ownerId ? employeesById.get(ownerId) ?? null : null} size={44} live={stats.clonesRunning > 0 || model.items.some((item) => item.ownerId === ownerId && item.thinking)} muted={ownerId ? employeeOffline(ownerId, props.data) : false} />
                    <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                            <FitText kind="label" lines={1} text={ownerName(ownerId, employeesById, t)} className="min-w-0 flex-1 text-body text-[var(--social-fg)]" />
                            {paused ? <PausedTag /> : null}
                            {stats.need > 0 ? <NeedCount n={stats.need} /> : null}
                        </div>
                        <div className="mt-1.5 flex items-center gap-3">
                            <div className="h-1.5 min-w-0 flex-1 rounded-full bg-[var(--social-muted)]" title={t('workbench.dash.inHand', { n: countText(stats.inHand) })}>
                                {stats.inHand > 0 ? <div className="h-full rounded-full bg-[var(--social-fg)]" style={{ width: `${(stats.inHand / max) * 100}%` }} /> : null}
                            </div>
                            <span className={cn('shrink-0 text-caption tabular-nums', stats.inHand > 0 ? 'text-[var(--social-fg-muted)]' : 'text-[var(--social-fg-subtle)]')}>{t('workbench.dash.inHand', { n: countText(stats.inHand) })}</span>
                            {stats.clones > 0 ? (
                                <span className="shrink-0 text-caption tabular-nums text-[var(--social-fg-muted)]">{t('workbench.dash.clonesShort', { n: stats.clones })}</span>
                            ) : null}
                        </div>
                    </div>
                </button>
            ))}
        </div>
    )
}

// Main columns always; the three overview columns (inbox, issues, memories) get their own columns from 1440 wide and
// fold into the name's second line below that. The last column is the ListRow chevron.
// Number columns are 96 wide and right-aligned, last activity 112, the load bar 200; the name takes the rest.
const COLS_NARROW = 'grid-cols-[44px_minmax(160px,1fr)_repeat(3,96px)_112px_200px_16px]'
const COLS_WIDE = 'min-[1440px]:grid-cols-[44px_minmax(160px,1fr)_repeat(6,96px)_112px_200px_16px]'
const WIDE_ONLY = 'hidden min-[1440px]:block'

/**
 * Desktop staff table (W8 + overview spec): one 68-high row per employee. A row opens the workbench filtered to that
 * employee.
 */
function LoadTable(props: DashboardProps) {
    const { model, employeesById, overview, t } = props.data
    const rows = loadRows(props.data)
    const max = Math.max(1, ...rows.map((row) => row.stats.inHand))
    const extra = overview !== null
    const grid = cn('grid items-center gap-x-4 px-4', COLS_NARROW, extra && COLS_WIDE)
    const head = 'text-caption text-[var(--social-fg-muted)]'
    const secondLine = (row: LoadRow) => {
        if (!row.overview) return null
        const part = (key: string, n: number) => `${t(key)} ${countText(n)}`
        return [part('workbench.table.inbox', row.overview.inboxCount), part('workbench.table.issues', row.overview.openIssueCount), part('workbench.table.memories', row.overview.memoryCount)].join(' · ')
    }
    return (
        <div className={cn(CARD, 'overflow-x-auto px-0 py-1 [--ring-gap:var(--social-surface)]')}>
            <div className={cn(grid, 'h-9 min-w-[760px]')} aria-hidden="true">
                <span />
                <span className={head}>{t('workbench.table.name')}</span>
                <span className={cn(head, 'text-right')}>{t('workbench.table.need')}</span>
                <span className={cn(head, 'text-right')}>{t('workbench.table.running')}</span>
                <span className={cn(head, 'text-right')}>{t('workbench.table.clones')}</span>
                {extra ? (
                    <>
                        <span className={cn(head, WIDE_ONLY, 'text-right')}>{t('workbench.table.inbox')}</span>
                        <span className={cn(head, WIDE_ONLY, 'text-right')}>{t('workbench.table.issues')}</span>
                        <span className={cn(head, WIDE_ONLY, 'text-right')}>{t('workbench.table.memories')}</span>
                    </>
                ) : null}
                <span className={cn(head, 'text-right')}>{t('workbench.table.last')}</span>
                <span className={head}>{t('workbench.table.load')}</span>
                <span />
            </div>
            {rows.map((row) => {
                const { ownerId, stats } = row
                const name = ownerName(ownerId, employeesById, t)
                const second = secondLine(row)
                return (
                    <button
                        key={ownerId ?? '__none'}
                        type="button"
                        onClick={() => props.onOwner(ownerId)}
                        aria-label={t('workbench.table.rowLabel', { name, need: stats.need, running: stats.running, clones: stats.clones })}
                        className={cn(grid, 'social-pressable h-[68px] w-full min-w-[760px] border-t border-[var(--social-border)] text-left')}
                    >
                        <EmployeeFace employee={row.employee} size={44} live={stats.clonesRunning > 0 || model.items.some((item) => item.ownerId === ownerId && item.thinking)} muted={ownerId ? employeeOffline(ownerId, props.data) : false} />
                        <span className="min-w-0">
                            <span className="flex min-w-0 items-center gap-2">
                                <FitText kind="label" lines={1} text={name} className="min-w-0 text-body font-semibold text-[var(--social-fg)]" />
                                {row.paused ? <PausedTag /> : null}
                            </span>
                            {second ? <span className="block text-caption tabular-nums text-[var(--social-fg-muted)] min-[1440px]:hidden">{second}</span> : null}
                        </span>
                        <span className="flex justify-end text-body"><NeedCount n={stats.need} /></span>
                        <span className="text-right text-body"><Count n={stats.running} /></span>
                        <span className="text-right text-body"><Count n={stats.clones} /></span>
                        {extra ? (
                            <>
                                <span className={cn(WIDE_ONLY, 'text-right text-body')}><Count n={row.overview?.inboxCount} /></span>
                                <span className={cn(WIDE_ONLY, 'text-right text-body')}><Count n={row.overview?.openIssueCount} /></span>
                                <span className={cn(WIDE_ONLY, 'text-right text-body')}><Count n={row.overview?.memoryCount} /></span>
                            </>
                        ) : null}
                        <span className="whitespace-nowrap text-right text-footnote tabular-nums text-[var(--social-fg-muted)]">
                            {row.lastAt === null ? <Count n={0} /> : formatRelativeTime(row.lastAt, t) ?? '—'}
                        </span>
                        <LoadBar n={stats.inHand} max={max} label={t('workbench.dash.inHand', { n: stats.inHand })} />
                        <ChevronRightIcon className="h-4 w-4 shrink-0 text-[var(--social-fg-subtle)]" />
                    </button>
                )
            })}
        </div>
    )
}

const MEMORY_BARS = 8

/**
 * 记忆 (overview spec): total and new today, memories per employee as bars (8 at most, the rest as "其他 N 位"), and
 * the 3 newest. Side by side from 1024 wide, one above the other below that. Needs GET /api/employees/overview.
 */
function MemorySection(props: { data: WorkbenchData }) {
    const { overview, employeesById, t } = props.data
    const navigate = useNavigate()
    if (!overview) return null
    const rows = overview.employees.filter((row) => row.status !== 'retired').sort((a, b) => b.memoryCount - a.memoryCount)
    const top = rows.slice(0, MEMORY_BARS)
    const rest = rows.slice(MEMORY_BARS)
    const restCount = rest.reduce((sum, row) => sum + row.memoryCount, 0)
    const max = Math.max(1, ...top.map((row) => row.memoryCount))
    const recent = overview.employees
        .flatMap((row) => row.recentMemories.map((memory) => ({ ...memory, employeeId: row.employeeId, name: row.name })))
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 3)
    const nameOf = (id: string, fallback: string) => employeesById.get(id)?.name ?? fallback
    return (
        <Section title={t('workbench.memory.title')}>
            <div className="grid grid-cols-2 gap-2">
                <Tile label={t('workbench.memory.total')} value={overview.summary.memoryCount} />
                <Tile label={t('workbench.memory.today')} value={overview.summary.memoryNewToday} />
            </div>
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
                <div className={CARD}>
                    <div className="mb-2 text-footnote text-[var(--social-fg-muted)]">{t('workbench.memory.byEmployee')}</div>
                    {top.map((row) => (
                        <div key={row.employeeId} className="flex h-9 items-center gap-3">
                            <EmployeeFace employee={props.data.employeesById.get(row.employeeId) ?? null} seed={row.employeeId} size={24} muted={employeeOffline(row.employeeId, props.data)} />
                            <FitText kind="label" lines={1} text={nameOf(row.employeeId, row.name)} className="w-28 shrink-0 text-footnote text-[var(--social-fg)] lg:w-40" />
                            <span className="h-1.5 min-w-0 flex-1 rounded-full bg-[var(--social-muted)]">
                                {row.memoryCount > 0 ? <span className="block h-full rounded-full bg-[var(--social-fg)]" style={{ width: `${(row.memoryCount / max) * 100}%` }} /> : null}
                            </span>
                            <span className="w-8 shrink-0 text-right text-footnote"><Count n={row.memoryCount} /></span>
                        </div>
                    ))}
                    {rest.length > 0 && restCount > 0 ? (
                        <div className="flex h-9 items-center text-footnote tabular-nums text-[var(--social-fg-muted)]">
                            {t('workbench.memory.others', { n: rest.length, m: restCount })}
                        </div>
                    ) : null}
                    {top.length === 0 ? <div className="py-3 text-footnote text-[var(--social-fg-muted)]">{t('workbench.dash.none')}</div> : null}
                </div>
                <div className={cn(CARD, 'py-1')}>
                    <div className="pb-1 pt-3 text-footnote text-[var(--social-fg-muted)]">{t('workbench.memory.recent')}</div>
                    {recent.length === 0 ? <div className="py-3 text-footnote text-[var(--social-fg-muted)]">{t('workbench.dash.none')}</div> : null}
                    {recent.map((memory) => (
                        <button
                            key={memory.id}
                            type="button"
                            onClick={() => void navigate({ to: '/employees/$employeeId', params: { employeeId: memory.employeeId }, state: { section: 'memory' } as never })}
                            className="social-pressable flex min-h-[68px] w-full items-center gap-3 rounded-control py-2 text-left"
                        >
                            <EmployeeFace employee={props.data.employeesById.get(memory.employeeId) ?? null} seed={memory.employeeId} size={44} muted={employeeOffline(memory.employeeId, props.data)} />
                            <span className="min-w-0 flex-1">
                                <FitText kind="preview" lines={2} text={memory.text} className="text-body text-[var(--social-fg)]" />
                                <span className="block text-caption tabular-nums text-[var(--social-fg-muted)]">{nameOf(memory.employeeId, memory.name)} · {formatRelativeTime(memory.createdAt, t)}</span>
                            </span>
                            <ChevronRightIcon className="h-4 w-4 shrink-0 text-[var(--social-fg-subtle)]" />
                        </button>
                    ))}
                </div>
            </div>
        </Section>
    )
}

/**
 * Last 7 days, handed out vs finished: paired bars on one axis. Two neutral inks (counts, not states), a legend,
 * labels on today only, a tooltip on hover, and a table for screen readers.
 */
function Week(props: { data: WorkbenchData; className?: string; stretch?: boolean }) {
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
            <div className={cn(CARD, props.stretch && 'flex flex-1 flex-col')}>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-[var(--social-fg-muted)]">
                    <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--social-fg-subtle)]" />{t('workbench.dash.added')}</span>
                    <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--social-fg)]" />{t('workbench.dash.finished')}</span>
                </div>
                <div className={cn('relative mt-5 flex items-end justify-between border-b border-[var(--social-border)] px-1', props.stretch && 'mt-auto pt-5')} aria-hidden="true">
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
