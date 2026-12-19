import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { DndContext, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { ReactNode } from 'react'
import { SCHEDULE_AGENTS } from '@hapi/protocol/schedules'
import type { Employee, EmployeeInput } from '@/types/api'
import { LoadingState } from '@/components/LoadingState'
import { ChevronRightIcon, PlusCircleIcon } from '@/components/mobile/icons'
import { MobilePageHeader } from '@/components/mobile/MobileTabBar'
import { MobileSearchField } from '@/components/mobile/MobileSearchField'
import { TabScreen } from '@/components/mobile/TabScreen'
import { shortenHomePath } from '@/components/NewSession/DirectorySection'
import { getMachineTitle } from '@/components/NewSession/MachineSelector'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/EmptyState'
import { ChoiceChips, FormField } from '@/components/ui/FormControls'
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
/** One row of the staff list that the user can drag to a new place (mouse: drag; touch: hold, then drag). */
function SortableRow(props: { id: string; disabled: boolean; children: (drag: { ref: (node: HTMLElement | null) => void; style: React.CSSProperties; handlers: Record<string, unknown> }) => ReactNode }) {
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: props.id, disabled: props.disabled })
    return props.children({
        ref: setNodeRef,
        style: {
            transform: CSS.Transform.toString(transform),
            transition,
            position: 'relative',
            zIndex: isDragging ? 10 : undefined,
            opacity: isDragging ? 0.85 : undefined,
            touchAction: props.disabled ? undefined : 'manipulation'
        },
        handlers: props.disabled ? {} : { ...attributes, ...listeners }
    })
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
    const [ownCreateOpen, setOwnCreateOpen] = useState(false)
    const createOpen = props.createOpen ?? ownCreateOpen
    const setCreateOpen = props.onCreateOpenChange ?? setOwnCreateOpen
    const { create, reorder } = useEmployeeActions(api)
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
    const row = (employee: Employee, drag?: { ref: (node: HTMLElement | null) => void; style: React.CSSProperties; handlers: Record<string, unknown> }) => (
        <FeedRow
            key={employee.id}
            ref={drag?.ref as React.Ref<HTMLButtonElement> | undefined}
            style={drag?.style}
            {...(drag?.handlers ?? {})}
            onClick={() => open(employee.id)}
            aria-current={panel && props.selectedId === employee.id ? 'page' : undefined}
            avatar={<EmployeeFace employee={employee} size={44} muted={employeeIsOffline(employee, liveSessions)} />}
            title={title(employee)}
            aside={<StatusBadge status={employee.status} />}
            subtitle={employee.directory}
        />
    )
    // The order is the whole list (archived ones keep their place after the active ones); a search turns dragging off.
    const active = shown.filter((employee) => employee.status !== 'retired')
    const handleDragEnd = (event: DragEndEvent) => {
        const { active: dragged, over } = event
        if (!over || dragged.id === over.id) return
        const ids = active.map((employee) => employee.id)
        const moved = arrayMove(ids, ids.indexOf(String(dragged.id)), ids.indexOf(String(over.id)))
        const rest = employees.filter((employee) => employee.status === 'retired').map((employee) => employee.id)
        reorder.mutate([...moved, ...rest])
    }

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
                    {/* Always-on search by name, like the other list pages (B3). */}
                    <div className="px-5 pb-3 pt-1">
                        <MobileSearchField value={query} onChange={setQuery} placeholder={t('employees.search')} />
                    </div>
                    {shown.length === 0 ? (
                        <div className="px-6 py-12 text-center text-footnote text-[var(--social-fg-muted)]">{t('employees.search.noMatch')}</div>
                    ) : null}
                    {/* Phone and desktop share one row: the feed row with the orb (B1). */}
                    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                        <SortableContext items={active.map((employee) => employee.id)} strategy={verticalListSortingStrategy}>
                            {active.map((employee) => (
                                <SortableRow key={employee.id} id={employee.id} disabled={Boolean(needle)}>
                                    {(drag) => row(employee, drag)}
                                </SortableRow>
                            ))}
                        </SortableContext>
                    </DndContext>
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
                            {showArchived || needle ? archived.map((employee) => row(employee)) : null}
                        </>
                    ) : null}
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
