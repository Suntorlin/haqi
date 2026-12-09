import { FitLine } from '@/components/ui/FitText'
import { CountBadge } from '@/components/ui/badge'
import { UsersIcon } from '@/components/mobile/icons'
import { Orb } from '@/components/mobile/SessionAvatar'
import { cn } from '@/lib/utils'
import type { Employee } from '@/types/api'

/** Who the list is filtered to: one employee, or the work no employee owns (null id). */
export type Owner = { ownerId: string | null } | null

export type Translate = (key: string, params?: Record<string, string | number>) => string

export function ownerName(ownerId: string | null, employees: Map<string, Employee>, t: Translate): string {
    if (!ownerId) return t('workbench.unassigned')
    return employees.get(ownerId)?.name ?? ownerId
}

/**
 * "Needs you": a caution dot and caution text. The caution triangle stays for permission requests only (design
 * director, 12-09).
 */
export function NeedText(props: { children: React.ReactNode; className?: string }) {
    return (
        <span className={cn('inline-flex min-w-0 items-center gap-1.5 text-[var(--social-warning)]', props.className)}>
            <CautionDot />
            <FitLine text={props.children} />
        </span>
    )
}

export function CautionDot(props: { className?: string }) {
    return <span aria-hidden="true" className={cn('inline-block h-2 w-2 shrink-0 rounded-full bg-[var(--social-warning)]', props.className)} />
}

/** A neutral ring that turns while the work thinks (the only "running" signal). */
function LiveRing(props: { live: boolean; size: number; children: React.ReactNode }) {
    if (!props.live) return <>{props.children}</>
    const ring = Math.max(2, Math.round(props.size * 0.04))
    const gap = Math.max(2, Math.round(props.size * 0.05))
    return (
        <span className="relative inline-flex shrink-0" style={{ padding: ring + gap }}>
            <span className="social-ring-live absolute inset-0 rounded-full" style={{ background: 'var(--ring-live)' }} aria-hidden="true" />
            <span className="absolute rounded-full bg-[var(--ring-gap,var(--social-canvas))]" style={{ inset: ring }} aria-hidden="true" />
            <span className="relative inline-flex">{props.children}</span>
        </span>
    )
}

/**
 * An employee's face: the employee's orb, seeded by the employee id like the employee pages (W9); work with no owner
 * keeps a muted disc with the people icon. Running work turns the neutral ring; questions that wait on the user are a
 * caution count on the corner; nothing in hand is muted.
 */
export function EmployeeFace(props: {
    employee: Employee | null
    /** The employee id when the employee row is not loaded yet (overview rows); the orb stays the same. */
    seed?: string
    size: number
    live?: boolean
    need?: number
    muted?: boolean
    className?: string
}) {
    const inner = props.live ? props.size - 2 * (Math.max(2, Math.round(props.size * 0.04)) + Math.max(2, Math.round(props.size * 0.05))) : props.size
    const seed = props.employee?.id ?? props.seed
    const face = seed ? (
        <Orb seed={seed} size={inner} muted={props.muted} />
    ) : (
        <span
            className={cn(
                'flex shrink-0 items-center justify-center rounded-full bg-[var(--social-muted)] text-[var(--social-fg-muted)]',
                props.muted && 'opacity-60'
            )}
            style={{ width: inner, height: inner }}
            aria-hidden="true"
        >
            <UsersIcon className="h-1/2 w-1/2" />
        </span>
    )
    return (
        <span className={cn('relative inline-flex shrink-0', props.className)}>
            <LiveRing live={Boolean(props.live)} size={props.size}>{face}</LiveRing>
            {props.need ? <CountBadge count={props.need} className="absolute -right-1 -top-1" /> : null}
        </span>
    )
}
