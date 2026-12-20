import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { DndContext, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { ReactNode } from 'react'
import { SCHEDULE_AGENTS } from '@hapi/protocol/schedules'
import type { Employee, EmployeeInput } from '@/types/api'
import { LoadingState } from '@/components/LoadingState'
import { ArchiveBoxIcon, ChevronRightIcon, GripIcon, PlusCircleIcon } from '@/components/mobile/icons'
import { ContextMenuItem } from '@/components/mobile/ContextMenu'
import { SessionActionMenu } from '@/components/SessionActionMenu'
import { SessionSnoozeDialog } from '@/components/SessionSnoozeDialog'
import { useLongPress } from '@/hooks/useLongPress'
import { SNOOZE_FOREVER } from '@/lib/session-pins'
import { formatSnoozeStatus } from '@/lib/session-snooze'
import { EMPLOYEE_SNOOZE_FOREVER } from '@hapi/protocol/schemas'
import { MobilePageHeader } from '@/components/mobile/MobileTabBar'
import { MobileSearchField } from '@/components/mobile/MobileSearchField'
import { TabScreen } from '@/components/mobile/TabScreen'
import { shortenHomePath } from '@/components/NewSession/DirectorySection'
import { getMachineTitle } from '@/components/NewSession/MachineSelector'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/EmptyState'
import { ChoiceChips, FormField, SegmentedControl } from '@/components/ui/FormControls'
import { FeedRow } from '@/components/ui/FeedRow'
import { IconButton } from '@/components/ui/IconButton'
import { InputHistory } from '@/components/ui/InputHistory'
import { TextField } from '@/components/ui/TextField'
import { useEmployeeActions } from '@/hooks/mutations/useEmployeeActions'
import { useSessions } from '@/hooks/queries/useSessions'
import { useDirectorySuggestions } from '@/hooks/useDirectorySuggestions'
import { useRecentPaths } from '@/hooks/useRecentPaths'
import { useEmployees } from '@/hooks/queries/useEmployees'
import { useMachines } from '@/hooks/queries/useMachines'
import { useAppContext } from '@/lib/app-context'
import { apiErrorText } from '@/lib/schedules'
import { useTranslation } from '@/lib/use-translation'
import { cn } from '@/lib/utils'
import { employeeIsOffline } from '@/lib/employee-fold'
import { EmployeeFace } from '@/routes/workbench/parts'
import { PinnedEmployeesStrip } from './PinnedEmployeesStrip'
import { AttentionMark, AttentionMarks } from './attention'
import { useEmployeeAttentionActions, useEmployeesAttention, useGlobalLedger } from '@/hooks/queries/useEmployeeAttention'
import { LedgerList } from './attention'
import type { EmployeeAttentionCounts } from '@/types/api'

function title(employee: Employee): string {
    return `${employee.emoji ? `${employee.emoji} ` : ''}${employee.name}`
}

function StatusBadge(props: { status: Employee['status'] }) {
    const { t } = useTranslation()
    if (props.status === 'active') return null
    return <Badge>{t(`employees.status.${props.status}`)}</Badge>
}

/** Name, machine, folder, agent: the least a new employee needs; everything else has a default. */
function CreateEmployeeDialog(props: {
    open: boolean
    isPending: boolean
    onClose: () => void
    onSubmit: (input: EmployeeInput) => Promise<void>
}) {
    const { t } = useTranslation()
    const { api } = useAppContext()
    const { machines } = useMachines(api, props.open)
    const [name, setName] = useState('')
    const [emoji, setEmoji] = useState('')
    const [machineId, setMachineId] = useState('')
    const [directory, setDirectory] = useState('')
    const [agent, setAgent] = useState<EmployeeInput['agent']>('claude')
    const [error, setError] = useState<string | null>(null)
    const { getRecentPaths, getLastUsedMachineId } = useRecentPaths()
    const { sessions } = useSessions(props.open ? api : null)
    const recentPaths = useMemo(() => getRecentPaths(machineId || null), [getRecentPaths, machineId])
    const pathOptions = useDirectorySuggestions(machineId || null, sessions, recentPaths)
    const latestSessionPath = useMemo(
        () => sessions.find((session) => session.metadata?.machineId === machineId && session.metadata?.path)?.metadata?.path ?? null,
        [sessions, machineId]
    )

    // Inherit from sessions: preselect the machine used last.
    useEffect(() => {
        if (!props.open || machines.length === 0) return
        if (machineId && machines.find((machine) => machine.id === machineId)) return
        const lastUsed = getLastUsedMachineId()
        // No last choice: an always-on machine first, so the employee does not live on a laptop that may leave.
        const found = (lastUsed ? machines.find((machine) => machine.id === lastUsed) : null)
            ?? machines.find((machine) => machine.metadata?.role !== 'portable')
            ?? machines[0]
        if (found) setMachineId(found.id)
    }, [props.open, machines, machineId, getLastUsedMachineId])

    // Prefill the folder once per opening: this browser's last path, else the machine's latest session folder.
    const prefilled = useRef(false)
    useEffect(() => {
        if (!props.open) { prefilled.current = false; return }
        if (prefilled.current || !machineId) return
        const candidate = recentPaths[0] ?? latestSessionPath
        if (!candidate) return
        prefilled.current = true
        setDirectory((current) => current.trim() ? current : candidate)
    }, [props.open, machineId, recentPaths, latestSessionPath])

    const submit = async () => {
        if (!name.trim() || !directory.trim() || !machineId) {
            setError(t('employees.form.missing'))
            return
        }
        setError(null)
        try {
            await props.onSubmit({
                name: name.trim(),
                ...(emoji.trim() ? { emoji: emoji.trim() } : {}),
                machineId,
                directory: directory.trim(),
                agent
            })
        } catch (cause) {
            setError(`${t('employees.form.failed')}: ${apiErrorText(cause)}`)
        }
    }

    return (
        <Dialog open={props.open} onOpenChange={(open) => { if (!open) props.onClose() }}>
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <DialogTitle>{t('employees.new')}</DialogTitle>
                </DialogHeader>
                {/* Same gap under the title as the other "new" dialogs (A1). */}
                <div className="mt-4 flex flex-col gap-4">
                    <FormField label={t('employees.form.name')} htmlFor="employee-name">
                        <TextField id="employee-name" value={name} onChange={(event) => setName(event.target.value)} />
                    </FormField>
                    <FormField label={t('employees.form.emoji')} htmlFor="employee-emoji" optional>
                        <TextField id="employee-emoji" value={emoji} onChange={(event) => setEmoji(event.target.value)} />
                    </FormField>
                    <ChoiceChips
                        label={t('employees.form.machine')}
                        value={machineId as never}
                        options={machines.map((machine) => ({ value: machine.id, label: getMachineTitle(machine) }))}
                        onChange={(value) => {
                            setMachineId(value)
                            const fromSessions = sessions.find((session) => session.metadata?.machineId === value && session.metadata?.path)?.metadata?.path
                            setDirectory(getRecentPaths(value)[0] ?? fromSessions ?? '')
                        }}
                    />
                    <FormField label={t('employees.form.directory')} htmlFor="employee-directory" hint={t('employees.form.directoryHint')}>
                        <InputHistory
                            items={pathOptions}
                            label={t('newSession.recent')}
                            format={shortenHomePath}
                            onPick={(path) => setDirectory(path)}
                        >
                            {({ trailing }) => (
                                <TextField
                                    id="employee-directory"
                                    value={directory}
                                    onChange={(event) => setDirectory(event.target.value)}
                                    trailing={trailing}
                                />
                            )}
                        </InputHistory>
                    </FormField>
                    <ChoiceChips
                        label={t('employees.form.agent')}
                        value={agent}
                        options={SCHEDULE_AGENTS.map((value) => ({ value, label: value }))}
                        optionClassName="capitalize"
                        onChange={(value) => setAgent(value)}
                    />
                    {error ? <p className="text-footnote text-[var(--social-danger)]">{error}</p> : null}
                    <Button onClick={() => { void submit() }} disabled={props.isPending}>
                        {t('employees.form.create')}
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    )
}

/**
 * Digital employees: persistent identities with their own memory and main session.
 * - page: the phone's top-level page, with the tab bar.
 * - panel: the desktop list column beside the detail pane.
 */
/** snoozeUntil as the snooze helpers count it: no end is Infinity there. */
function wakeTime(employee: Employee): number | null {
    const until = employee.snoozeUntil ?? null
    return until === null ? null : until >= EMPLOYEE_SNOOZE_FOREVER ? SNOOZE_FOREVER : until
}

/** Snoozed and not yet back: the row folds into the 挂起 section. */
export function isEmployeeSnoozed(employee: Employee, now: number): boolean {
    const until = wakeTime(employee)
    return until !== null && until > now
}

/**
 * One row of the staff list, like a session row: a tap opens the employee, a long press or right click opens its
 * menu (pin, snooze, archive), and a grip drags it (phones: on the right; desktop: a thin strip on the left on hover).
 */
function EmployeeRow(props: {
    employee: Employee
    sortable: boolean
    selected: boolean
    offline: boolean
    attention: EmployeeAttentionCounts | undefined
    onOpen: () => void
    onPatch: (patch: { pinned?: boolean; snoozeUntil?: number | null; status?: Employee['status'] }) => Promise<unknown>
}) {
    const { t, locale } = useTranslation()
    const employee = props.employee
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: employee.id, disabled: !props.sortable })
    const [menuOpen, setMenuOpen] = useState(false)
    const [anchor, setAnchor] = useState({ x: 0, y: 0 })
    const [snoozeOpen, setSnoozeOpen] = useState(false)
    const longPress = useLongPress({
        onLongPress: (point) => { setAnchor(point); setMenuOpen(true) },
        onClick: () => { if (!menuOpen) props.onOpen() },
        threshold: 500
    })
    const now = Date.now()
    const until = wakeTime(employee)
    const snoozeStatus = until !== null && until > now ? formatSnoozeStatus(until, now, locale, t) : null
    const saveSnooze = async (value: number | null) => {
        await props.onPatch({ snoozeUntil: value === null ? null : value === SNOOZE_FOREVER ? EMPLOYEE_SNOOZE_FOREVER : value })
    }
    const retired = employee.status === 'retired'
    return (
        <div
            ref={setNodeRef}
            style={{ transform: CSS.Transform.toString(transform), transition }}
            className={cn('group/employee relative', isDragging ? 'z-10 bg-[var(--social-surface)] opacity-70' : '')}
        >
            <FeedRow
                {...longPress}
                aria-current={props.selected ? 'page' : undefined}
                avatar={(
                    <span className="relative inline-flex">
                        <EmployeeFace employee={employee} size={44} muted={props.offline} />
                        <AttentionMark counts={props.attention} className="absolute -right-1 -top-1" />
                    </span>
                )}
                title={title(employee)}
                aside={snoozeStatus ? <span>{snoozeStatus}</span> : <StatusBadge status={employee.status} />}
                // What the employee waits on the user for, as marks and numbers; where it works after.
                status={<AttentionMarks counts={props.attention} />}
                subtitle={props.attention && props.attention.decide + props.attention.unclosed + props.attention.unread > 0 ? undefined : employee.directory}
            />
            {props.sortable ? (
                <button
                    type="button"
                    aria-label={t('employees.list.drag')}
                    {...attributes}
                    {...listeners}
                    className="absolute inset-y-0 right-0 flex w-11 touch-none select-none items-center justify-center text-[var(--social-fg-subtle)] opacity-60 active:cursor-grabbing lg:left-0 lg:right-auto lg:w-3 lg:cursor-grab lg:opacity-0 lg:hover:opacity-100 lg:focus-visible:opacity-100 group-hover/employee:lg:opacity-100"
                >
                    <GripIcon className="h-4 w-4 lg:h-3 lg:w-3" />
                </button>
            ) : null}
            <SessionActionMenu
                isOpen={menuOpen}
                onClose={() => setMenuOpen(false)}
                sessionActive
                pinned={Boolean(employee.pinned)}
                onTogglePin={retired ? undefined : () => void props.onPatch({ pinned: !employee.pinned })}
                onSnooze={retired ? undefined : (value) => void saveSnooze(value)}
                onSnoozeCustom={() => setSnoozeOpen(true)}
                onUnsnooze={snoozeStatus === null ? undefined : () => void saveSnooze(null)}
                snoozeStatus={snoozeStatus ?? undefined}
                endItems={(
                    <ContextMenuItem
                        icon={<ArchiveBoxIcon />}
                        label={retired ? t('employees.detail.unarchive') : t('employees.detail.archive')}
                        onSelect={() => { setMenuOpen(false); void props.onPatch({ status: retired ? 'active' : 'retired' }) }}
                    />
                )}
                anchorPoint={anchor}
            />
            <SessionSnoozeDialog isOpen={snoozeOpen} onClose={() => setSnoozeOpen(false)} onSnooze={saveSnooze} />
        </div>
    )
}

export default function EmployeesListPage(props: {
    variant?: 'page' | 'panel'
    selectedId?: string | null
    /** Desktop: the layout owns the create dialog, so its empty pane can open it too. */
    createOpen?: boolean
    onCreateOpenChange?: (open: boolean) => void
}) {
    const variant = props.variant ?? 'page'
    const { api } = useAppContext()
    const { t } = useTranslation()
    const navigate = useNavigate()
    const { employees, isLoading, error } = useEmployees(api)
    const { sessions: liveSessions } = useSessions(api)
    const attention = useEmployeesAttention(api)
    // 员工 | 事项: the staff list, or every employee's things in one table. The workbench opens 事项 with { tab: 'things' }.
    const openWith = useRouterState({ select: (state) => (state.location.state as { tab?: string } | undefined)?.tab })
    const [tab, setTab] = useState<'staff' | 'things'>(() => {
        if (openWith === 'things') return 'things'
        try { return sessionStorage.getItem('hapi.employees.tab') === 'things' ? 'things' : 'staff' } catch { return 'staff' }
    })
    useEffect(() => {
        try { sessionStorage.setItem('hapi.employees.tab', tab) } catch { /* private mode */ }
    }, [tab])
    const { ledger, isLoading: ledgerLoading } = useGlobalLedger(api, tab === 'things')
    const ledgerActions = useEmployeeAttentionActions(api, '')
    const employeesById = useMemo(() => new Map(employees.map((employee) => [employee.id, employee])), [employees])
    const [ownCreateOpen, setOwnCreateOpen] = useState(false)
    const createOpen = props.createOpen ?? ownCreateOpen
    const setCreateOpen = props.onCreateOpenChange ?? setOwnCreateOpen
    const { create, reorder, update } = useEmployeeActions(api)
    // Same feel as the session list: a mouse drags after 4 px, a finger after holding 220 ms, so taps still open.
    const sensors = useSensors(
        useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
        useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } })
    )

    const handleCreate = async (input: EmployeeInput) => {
        const employee = await create.mutateAsync(input)
        setCreateOpen(false)
        navigate({ to: '/employees/$employeeId', params: { employeeId: employee.id } })
    }
    const open = (id: string) => navigate({ to: '/employees/$employeeId', params: { employeeId: id } })

    const panel = variant === 'panel'
    const [query, setQuery] = useState('')
    const needle = query.trim().toLowerCase()
    const shown = needle ? employees.filter((employee) => title(employee).toLowerCase().includes(needle)) : employees
    const archived = shown.filter((employee) => employee.status === 'retired')
    const [showArchived, setShowArchived] = useState(false)
    const now = Date.now()
    const offline = (employee: Employee) => employeeIsOffline(employee, liveSessions)
    const patch = (employee: Employee) => async (change: { pinned?: boolean; snoozeUntil?: number | null; status?: Employee['status'] }) =>
        await update.mutateAsync({ id: employee.id, patch: change })
    const row = (employee: Employee, sortable: boolean) => (
        <EmployeeRow
            key={employee.id}
            employee={employee}
            sortable={sortable}
            selected={panel && props.selectedId === employee.id}
            offline={offline(employee)}
            attention={attention[employee.id]}
            onOpen={() => open(employee.id)}
            onPatch={patch(employee)}
        />
    )
    // Like the session list: pinned on top, then the rest; snoozed ones fold into 挂起, archived ones fold last.
    const working = shown.filter((employee) => employee.status !== 'retired' && !isEmployeeSnoozed(employee, now))
    // A search hides the pinned strip (like the sessions page), so pinned matches show in the list.
    const pinnedRows = needle ? [] : working.filter((employee) => employee.pinned)
    const restRows = needle ? working : working.filter((employee) => !employee.pinned)
    const snoozed = shown.filter((employee) => employee.status !== 'retired' && isEmployeeSnoozed(employee, now))
    const [showSnoozed, setShowSnoozed] = useState(false)
    // Pinned employees live in the strip at the top; a drag moves a row of the list, and the saved order is the whole list.
    const handleDragEnd = (event: DragEndEvent) => {
        const { active: dragged, over } = event
        if (!over || dragged.id === over.id) return
        const ids = restRows.map((employee) => employee.id)
        const pinnedIds = pinnedRows.map((employee) => employee.id)
        const restIds = arrayMove(ids, ids.indexOf(String(dragged.id)), ids.indexOf(String(over.id)))
        const others = employees.filter((employee) => !pinnedIds.includes(employee.id) && !restIds.includes(employee.id)).map((employee) => employee.id)
        reorder.mutate([...pinnedIds, ...restIds, ...others])
    }
    const fold = (label: string, count: number, openState: boolean, toggle: () => void) => (
        <button
            type="button"
            aria-expanded={openState}
            onClick={toggle}
            className="flex min-h-11 w-full items-center gap-2 px-5 pt-3 text-left text-footnote font-semibold text-[var(--social-fg-muted)]"
        >
            <ChevronRightIcon className={cn('h-3.5 w-3.5 transition-transform', openState ? 'rotate-90' : '')} />
            {label} · {count}
        </button>
    )

    const header = {
        title: t('employees.title'),
        subtitle: employees.length > 0 ? t('employees.list.summary', { n: employees.length }) : undefined,
        actions: (
            <IconButton className="text-[var(--social-fg)]" label={t('employees.new')} onClick={() => setCreateOpen(true)}>
                <PlusCircleIcon className="h-[24px] w-[24px]" />
            </IconButton>
        )
    }
    const content = (
        <div className={panel ? 'pb-6 pt-1' : 'mx-auto w-full max-w-content pb-8 pt-1'}>
            {isLoading ? (
                <LoadingState className="flex w-full justify-center py-16" />
            ) : error ? (
                <EmptyState variant="page" title={t('employees.loadFailed')} subtitle={error} />
            ) : employees.length === 0 ? (
                <EmptyState
                    variant="page"
                    title={t('employees.empty.title')}
                    subtitle={t('employees.empty.subtitle')}
                    action={{ label: t('employees.new'), onClick: () => setCreateOpen(true) }}
                />
            ) : (
                <>
                    <div className="px-5 pb-3 pt-1">
                        <SegmentedControl
                            label={t('employees.title')}
                            value={tab}
                            options={[{ value: 'staff', label: t('employees.ledger.tab.staff') }, { value: 'things', label: t('employees.ledger.tab.things') }]}
                            onChange={setTab}
                        />
                    </div>
                    {tab === 'things' ? (
                        <div className="px-5">
                            {ledgerLoading && ledger.things.length === 0 ? (
                                <LoadingState className="flex w-full justify-center py-16" />
                            ) : ledger.things.length === 0 && ledger.loose.length === 0 ? (
                                <div className="py-12 text-center text-footnote text-[var(--social-fg-muted)]">{t('employees.ledger.empty')}</div>
                            ) : (
                                <LedgerList
                                    things={ledger.things}
                                    loose={ledger.loose}
                                    employeeId=""
                                    employeesById={employeesById}
                                    actions={ledgerActions}
                                    // A step opens on the employee's page, at its turn: the reader stays with the employee.
                                    onOpenTurn={(target) => void navigate({
                                        to: '/employees/$employeeId',
                                        params: { employeeId: target.employeeId },
                                        state: { focus: { sessionId: target.sessionId, turn: target.turnIndex, nonce: Date.now() } } as never,
                                    })}
                                />
                            )}
                        </div>
                    ) : (
                    <>
                    {/* Always-on search by name, like the other list pages (B3). */}
                    <div className="px-5 pb-3 pt-1">
                        <MobileSearchField value={query} onChange={setQuery} placeholder={t('employees.search')} />
                    </div>
                    {shown.length === 0 ? (
                        <div className="px-6 py-12 text-center text-footnote text-[var(--social-fg-muted)]">{t('employees.search.noMatch')}</div>
                    ) : null}
                    {/* Phone and desktop share one row: the feed row with the orb (B1). */}
                    {/* Pinned employees, like pinned chats: a row of circles at the top instead of rows in the list. */}
                    <PinnedEmployeesStrip
                        employees={pinnedRows}
                        isOffline={offline}
                        attention={attention}
                        onSelect={open}
                        onNewEmployee={() => setCreateOpen(true)}
                        onUnpin={(employee) => void patch(employee)({ pinned: false })}
                        onSnooze={async (employee, until) => {
                            await patch(employee)({ snoozeUntil: until === SNOOZE_FOREVER ? EMPLOYEE_SNOOZE_FOREVER : until })
                        }}
                        onArchive={(employee) => void patch(employee)({ status: 'retired' })}
                    />
                    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                        <SortableContext items={restRows.map((employee) => employee.id)} strategy={verticalListSortingStrategy}>
                            {restRows.map((employee) => row(employee, !needle))}
                        </SortableContext>
                    </DndContext>
                    {/* Snoozed employees fold under 挂起 until their wake time, like snoozed chats; a search opens the fold. */}
                    {snoozed.length > 0 ? (
                        <>
                            {fold(t('sessions.snoozed.section'), snoozed.length, showSnoozed || Boolean(needle), () => setShowSnoozed((value) => !value))}
                            {showSnoozed || needle ? snoozed.map((employee) => row(employee, false)) : null}
                        </>
                    ) : null}
                    {/* Archived (retired) employees fold at the end, like archived chats; a search opens the fold. */}
                    {archived.length > 0 ? (
                        <>
                            <button
                                type="button"
                                aria-expanded={showArchived || Boolean(needle)}
                                onClick={() => setShowArchived((value) => !value)}
                                className="flex min-h-11 w-full items-center gap-2 px-5 pt-3 text-left text-footnote font-semibold text-[var(--social-fg-muted)]"
                            >
                                <ChevronRightIcon className={cn('h-3.5 w-3.5 transition-transform', showArchived || needle ? 'rotate-90' : '')} />
                                {t('groups.archived', { n: archived.length })}
                            </button>
                            {showArchived || needle ? archived.map((employee) => row(employee, false)) : null}
                        </>
                    ) : null}
                    </>
                    )}
                </>
            )}
        </div>
    )
    const dialog = (
        <CreateEmployeeDialog
            open={createOpen}
            isPending={create.isPending}
            onClose={() => setCreateOpen(false)}
            onSubmit={handleCreate}
        />
    )

    if (!panel) {
        return (
            <TabScreen tab="employees" contentWidth {...header} overlays={dialog}>
                {content}
            </TabScreen>
        )
    }

    return (
        <div className="flex h-full min-h-0 flex-col bg-[var(--social-canvas)]">
            <MobilePageHeader {...header} />
            <div className="min-h-0 flex-1 overflow-y-auto">
                {content}
            </div>
            {dialog}
        </div>
    )
}
