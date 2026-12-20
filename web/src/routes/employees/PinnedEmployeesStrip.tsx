import { useCallback, useRef, useState } from 'react'
import type { Employee } from '@/types/api'
import { useEdgeBounce } from '@/hooks/useEdgeBounce'
import { useLongPress } from '@/hooks/useLongPress'
import { usePlatform } from '@/hooks/usePlatform'
import { FitText } from '@/components/ui/FitText'
import { useTranslation } from '@/lib/use-translation'
import { cn } from '@/lib/utils'
import { ArchiveBoxIcon, ChevronDownIcon, MoonIcon, PinOffIcon, PlusIcon } from '@/components/mobile/icons'
import { ContextMenu, ContextMenuItem, ContextMenuSeparator } from '@/components/mobile/ContextMenu'
import { SnoozeOptions } from '@/components/SessionActionMenu'
import { SessionSnoozeDialog } from '@/components/SessionSnoozeDialog'
import { EmployeeFace } from '@/routes/workbench/parts'
import type { EmployeeAttentionCounts } from '@/types/api'
import { AttentionMark } from './attention'

function PinnedEmployee(props: {
    employee: Employee
    offline: boolean
    attention: EmployeeAttentionCounts | undefined
    onSelect: (employeeId: string) => void
    onMenu: (employee: Employee, point: { x: number; y: number }) => void
}) {
    const { haptic } = usePlatform()
    const { employee } = props
    const pressHandlers = useLongPress({
        onLongPress: (point) => {
            haptic.impact('medium')
            props.onMenu(employee, point)
        },
        onClick: () => props.onSelect(employee.id),
        threshold: 450
    })
    const name = `${employee.emoji ? `${employee.emoji} ` : ''}${employee.name}`
    return (
        <button
            type="button"
            {...pressHandlers}
            className="flex w-16 shrink-0 select-none flex-col items-center gap-2 [-webkit-tap-highlight-color:transparent]"
            style={{ WebkitTouchCallout: 'none' }}
        >
            <span className="relative flex h-[46px] w-16 items-center justify-center">
                <EmployeeFace employee={employee} size={46} muted={props.offline} />
                <AttentionMark counts={props.attention} className="absolute right-1 top-0" />
            </span>
            <FitText kind="label" text={name} className="mt-1 w-full text-center text-caption text-[var(--social-fg-muted)]" />
        </button>
    )
}

/**
 * The row of pinned employees at the top of the staff list, the same as the pinned chats on the sessions page: a
 * pinned employee lives here instead of in the list below. Long-press / right-click to unpin, to snooze (it leaves
 * the row for the 挂起 section until it wakes, still pinned), or to archive. Nothing pinned → no row.
 */
export function PinnedEmployeesStrip(props: {
    employees: Employee[]
    isOffline: (employee: Employee) => boolean
    attention: Record<string, EmployeeAttentionCounts>
    onSelect: (employeeId: string) => void
    onNewEmployee: () => void
    onUnpin: (employee: Employee) => void
    onSnooze: (employee: Employee, until: number) => Promise<void>
    onArchive: (employee: Employee) => void
}) {
    const { t } = useTranslation()
    const [menu, setMenu] = useState<{ employee: Employee; point: { x: number; y: number } } | null>(null)
    const [snoozeExpanded, setSnoozeExpanded] = useState(false)
    const [snoozeTarget, setSnoozeTarget] = useState<Employee | null>(null)
    const closeMenu = useCallback(() => {
        setMenu(null)
        setSnoozeExpanded(false)
    }, [])
    const scrollerRef = useRef<HTMLDivElement>(null)
    const rowRef = useRef<HTMLDivElement>(null)
    useEdgeBounce(scrollerRef, rowRef, props.employees.length > 0)

    if (props.employees.length === 0) return null

    return (
        <div className="pb-1" role="group" aria-label={t('mobile.stories.pinned')}>
            {/* Same geometry as the pinned chats: 11px start = the 20px gutter minus the 9px beside a 46px circle. */}
            <div ref={scrollerRef} className="overflow-x-auto overscroll-x-none">
                <div ref={rowRef} className="flex w-max gap-2 pb-3 pl-3 pr-4 pt-1">
                    <button
                        type="button"
                        onClick={props.onNewEmployee}
                        className="flex w-16 shrink-0 flex-col items-center gap-2 [-webkit-tap-highlight-color:transparent]"
                    >
                        <span className="flex h-[46px] w-[46px] items-center justify-center rounded-full bg-[var(--social-muted)] text-[var(--social-fg-muted)] transition-colors hover:text-[var(--social-fg)]">
                            <PlusIcon className="h-5 w-5" />
                        </span>
                        <FitText kind="label" text={t('employees.new')} className="mt-1 w-full text-center text-caption text-[var(--social-fg-muted)]" />
                    </button>
                    {props.employees.map((employee) => (
                        <PinnedEmployee
                            key={employee.id}
                            employee={employee}
                            offline={props.isOffline(employee)}
                            attention={props.attention[employee.id]}
                            // A finger lifting after a long press sends a click: it must not open the employee under the menu.
                            onSelect={(employeeId) => {
                                if (!menu) props.onSelect(employeeId)
                            }}
                            onMenu={(target, point) => setMenu({ employee: target, point })}
                        />
                    ))}
                </div>
            </div>
            <ContextMenu open={menu !== null} anchorPoint={menu?.point ?? { x: 0, y: 0 }} onClose={closeMenu} label={t('session.more')}>
                <ContextMenuItem
                    icon={<PinOffIcon />}
                    label={t('session.action.unpin')}
                    onSelect={() => {
                        if (menu) props.onUnpin(menu.employee)
                        closeMenu()
                    }}
                />
                {menu ? (
                    <>
                        <ContextMenuItem
                            icon={<MoonIcon />}
                            label={t('session.action.snooze')}
                            hasPopup
                            expanded={snoozeExpanded}
                            onSelect={() => setSnoozeExpanded((expanded) => !expanded)}
                            trailing={(
                                <ChevronDownIcon className={cn('h-4 w-4 shrink-0 text-[var(--social-fg-subtle)] transition-transform', snoozeExpanded ? 'rotate-180' : '')} />
                            )}
                        />
                        {snoozeExpanded ? (
                            <SnoozeOptions
                                indent
                                onSnooze={(until) => {
                                    void props.onSnooze(menu.employee, until).catch((error) => console.error('Failed to snooze employee', error))
                                    closeMenu()
                                }}
                                onCustom={() => {
                                    setSnoozeTarget(menu.employee)
                                    closeMenu()
                                }}
                            />
                        ) : null}
                        <ContextMenuSeparator />
                        <ContextMenuItem
                            icon={<ArchiveBoxIcon />}
                            label={t('employees.detail.archive')}
                            onSelect={() => {
                                props.onArchive(menu.employee)
                                closeMenu()
                            }}
                        />
                    </>
                ) : null}
            </ContextMenu>
            <SessionSnoozeDialog
                isOpen={snoozeTarget !== null}
                onClose={() => setSnoozeTarget(null)}
                onSnooze={async (until) => {
                    if (snoozeTarget) await props.onSnooze(snoozeTarget, until)
                }}
            />
        </div>
    )
}
