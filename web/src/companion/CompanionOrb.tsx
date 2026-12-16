import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { useNavigate } from '@tanstack/react-router'
import { MicIcon } from '@/components/mobile/icons'
import { useIsMobileLayout } from '@/hooks/useIsMobileLayout'
import { useTranslation } from '@/lib/use-translation'
import { cn } from '@/lib/utils'
import { useAttention } from './attention'
import { journal } from './journal'
import { BACKSIDE_ACCENT, BACKSIDE_BG, StatusView } from './StatusView'
import { DRAG_THRESHOLD, ORB_SIZE, floorY, liftFor, orbInset, orbTop, panelBox, readLift, writeLift, type Rect } from './orbPosition'

/**
 * 小哈常驻悬浮物：任意页面右下角一块深色小屏，两只像素眼。
 * 点开：手机是底部抽屉，电脑是锚在悬浮物上方的浮层，里面就是小哈的背面（StatusView）。
 * 要留意（和背面右上角琥珀灯同一个来源）且比上次打开更新时，描边变琥珀并呼吸。
 */

/** Things the orb must stay above: every bottom bar (`.social-bar`: tab bar, composers, action bars), the desktop composer, install prompt, plan / question overlays. */
const AVOID = '[data-orb-avoid], .social-composer-glass, .social-bar'

const REDUCED = '(prefers-reduced-motion: reduce)'
function subscribeReduced(cb: () => void) {
    const mq = window.matchMedia?.(REDUCED)
    mq?.addEventListener('change', cb)
    return () => mq?.removeEventListener('change', cb)
}
const useReducedMotion = () => useSyncExternalStore(subscribeReduced, () => Boolean(window.matchMedia?.(REDUCED).matches), () => false)

function safeBottom(): number {
    const probe = document.createElement('div')
    probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding-bottom:env(safe-area-inset-bottom)'
    document.body.appendChild(probe)
    const value = parseFloat(getComputedStyle(probe).paddingBottom) || 0
    probe.remove()
    return value
}

function obstacles(): Rect[] {
    return [...document.querySelectorAll<HTMLElement>(AVOID)]
        .filter(el => el.offsetParent !== null || getComputedStyle(el).position === 'fixed')
        .map(el => el.getBoundingClientRect())
}

// Desktop popover: a 0.5px light hairline inside the edge (dark pages hide the shadow), then the usual float shadow.
// box-shadow, not border: Chrome paints a 0.5px border as 1px.
const POPOVER_SHADOW = 'inset 0 0 0 0.5px rgba(230,240,238,.14), var(--shadow-float)'

const OPEN_MS = 280
const CLOSE_MS = 200
const EASE = 'cubic-bezier(.2,.8,.2,1)'

export function CompanionOrb() {
    const { t } = useTranslation()
    const mobile = useIsMobileLayout()
    const reduced = useReducedMotion()
    const { unseen, markSeen } = useAttention()
    const orbRef = useRef<HTMLButtonElement>(null)
    const [top, setTop] = useState<number>()
    const [shift, setShift] = useState(0)
    const [open, setOpen] = useState(false)
    const lift = useRef(readLift())
    const drag = useRef<{ id: number; y0: number; x0: number; top0: number; moved: boolean } | null>(null)
    const dragged = useRef(false)
    const layout = useRef({ floor: 0, ceiling: 0, inset: 16 })

    const inset = orbInset(mobile)
    const relayout = useCallback(() => {
        if (drag.current?.moved) return
        const viewport = { width: window.innerWidth, height: window.innerHeight }
        const floor = floorY(obstacles(), viewport, inset, safeBottom())
        const ceiling = mobile ? 72 : 96
        layout.current = { floor, ceiling, inset }
        setTop(orbTop(floor, lift.current, ceiling))
    }, [inset, mobile])

    useLayoutEffect(() => {
        relayout()
        // Composer height, tab bar and install prompt change without a resize; a cheap poll keeps the orb above them.
        const timer = window.setInterval(relayout, 500)
        window.addEventListener('resize', relayout)
        window.visualViewport?.addEventListener('resize', relayout)
        return () => {
            window.clearInterval(timer)
            window.removeEventListener('resize', relayout)
            window.visualViewport?.removeEventListener('resize', relayout)
        }
    }, [relayout])

    const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
        if (e.button !== 0 || top === undefined) return
        drag.current = { id: e.pointerId, y0: e.clientY, x0: e.clientX, top0: top, moved: false }
        dragged.current = false
    }
    const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
        const d = drag.current
        if (!d || d.id !== e.pointerId) return
        const dy = e.clientY - d.y0, dx = e.clientX - d.x0
        if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
        if (!d.moved) { d.moved = true; e.currentTarget.setPointerCapture(e.pointerId) }
        const { floor, ceiling } = layout.current
        setTop(Math.max(ceiling, Math.min(floor - ORB_SIZE, d.top0 + dy)))
        // The orb may leave the edge a little while held; it snaps back on release.
        setShift(Math.max(-48, Math.min(0, dx)))
    }
    const onPointerEnd = (e: ReactPointerEvent<HTMLButtonElement>) => {
        const d = drag.current
        if (!d || d.id !== e.pointerId) return
        drag.current = null
        if (!d.moved) return
        dragged.current = true
        const { floor, ceiling } = layout.current
        lift.current = liftFor(floor, top ?? d.top0, ceiling)
        writeLift(lift.current)
        setShift(0)
        relayout()
    }
    const onClick = () => {
        if (dragged.current) { dragged.current = false; return }
        markSeen()
        setOpen(true)
    }

    if (top === undefined) return null
    const holding = Boolean(drag.current?.moved)
    return (
        <>
            <button
                ref={orbRef}
                type="button"
                aria-label={t(unseen ? 'companion.orb.openAttention' : 'companion.orb.open')}
                aria-haspopup="dialog"
                aria-expanded={open}
                data-attention={unseen ? 'true' : 'false'}
                className={cn('xiaoha-orb', unseen && 'xiaoha-orb--attention', holding && 'xiaoha-orb--held')}
                style={{ top, right: inset, transform: shift ? `translateX(${shift}px)` : undefined }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerEnd}
                onPointerCancel={onPointerEnd}
                onClick={onClick}
            >
                <span className="xiaoha-orb__eyes" aria-hidden>
                    <i /><i />
                </span>
            </button>
            <OrbPanel open={open} setOpen={setOpen} mobile={mobile} reduced={reduced} orbRef={orbRef} inset={inset} />
        </>
    )
}

function OrbPanel({ open, setOpen, mobile, reduced, orbRef, inset }: {
    open: boolean
    setOpen: (open: boolean) => void
    mobile: boolean
    reduced: boolean
    orbRef: React.RefObject<HTMLButtonElement | null>
    inset: number
}) {
    const { t } = useTranslation()
    const navigate = useNavigate()
    const contentRef = useRef<HTMLDivElement | null>(null)
    // The portal mounts the panel one render after `open`; the grow animation waits for the node.
    const [mounted, setMounted] = useState<HTMLDivElement | null>(null)
    const setContent = useCallback((node: HTMLDivElement | null) => { contentRef.current = node; setMounted(node) }, [])
    const overlayRef = useRef<HTMLDivElement>(null)
    const closing = useRef(false)
    const [box, setBox] = useState<ReturnType<typeof panelBox>>()
    const sheetDrag = useRef<{ id: number; y0: number; t0: number; dy: number } | null>(null)

    // Where the orb is, relative to the panel: the panel grows out of it and shrinks back into it.
    const origin = () => {
        const orb = orbRef.current?.getBoundingClientRect()
        const panel = contentRef.current?.getBoundingClientRect()
        if (!orb || !panel) return 'bottom right'
        return `${orb.left + orb.width / 2 - panel.left}px ${orb.top + orb.height / 2 - panel.top}px`
    }

    useLayoutEffect(() => {
        if (!open) { setBox(undefined); return }
        closing.current = false
        if (!mobile) {
            const orb = orbRef.current?.getBoundingClientRect()
            if (orb) setBox(panelBox(orb, { width: window.innerWidth, height: window.innerHeight }, inset))
        }
    }, [open, mobile, inset, orbRef])

    // Grow out of the orb once the panel is placed.
    useLayoutEffect(() => {
        const el = mounted
        if (!open || !el || reduced || (!mobile && !box)) return
        el.style.transformOrigin = origin()
        el.animate([{ transform: 'scale(.12)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: OPEN_MS, easing: EASE })
        overlayRef.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: OPEN_MS, easing: EASE })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, box, mobile, reduced, mounted])

    const close = useCallback(() => {
        const el = contentRef.current
        if (closing.current) return
        if (reduced || !el) { setOpen(false); return }
        closing.current = true
        const from = el.style.transform || 'none'
        el.style.transformOrigin = origin()
        const anim = el.animate([{ transform: from, opacity: 1 }, { transform: 'scale(.12)', opacity: 0 }], { duration: CLOSE_MS, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' })
        overlayRef.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: CLOSE_MS, fill: 'forwards' })
        anim.onfinish = () => { setOpen(false); closing.current = false }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [reduced, setOpen])

    // Phone: pull the grabber down to close.
    const onGrabDown = (e: ReactPointerEvent<HTMLDivElement>) => {
        sheetDrag.current = { id: e.pointerId, y0: e.clientY, t0: performance.now(), dy: 0 }
        e.currentTarget.setPointerCapture(e.pointerId)
    }
    const onGrabMove = (e: ReactPointerEvent<HTMLDivElement>) => {
        const d = sheetDrag.current, el = contentRef.current
        if (!d || d.id !== e.pointerId || !el) return
        d.dy = Math.max(0, e.clientY - d.y0)
        el.style.transform = d.dy ? `translateY(${d.dy}px)` : ''
    }
    const onGrabUp = (e: ReactPointerEvent<HTMLDivElement>) => {
        const d = sheetDrag.current, el = contentRef.current
        if (!d || d.id !== e.pointerId || !el) return
        sheetDrag.current = null
        const speed = d.dy / Math.max(1, performance.now() - d.t0)
        if (d.dy > 96 || (d.dy > 24 && speed > 0.5)) { close(); return }
        if (!reduced && d.dy) el.animate([{ transform: `translateY(${d.dy}px)` }, { transform: 'none' }], { duration: 200, easing: EASE })
        el.style.transform = ''
    }

    const panelStyle = mobile ? undefined : box ? { left: box.left, top: box.top, width: box.width, height: box.height } : { visibility: 'hidden' as const }
    return (
        <DialogPrimitive.Root open={open} onOpenChange={next => { if (!next) close() }}>
            <DialogPrimitive.Portal>
                <DialogPrimitive.Overlay ref={overlayRef} className={cn('fixed inset-0 z-[70]', mobile && 'bg-[var(--scrim)]')} />
                <DialogPrimitive.Content
                    ref={setContent}
                    aria-describedby={undefined}
                    onCloseAutoFocus={e => { e.preventDefault(); orbRef.current?.focus() }}
                    className={cn(
                        'fixed z-[70] flex flex-col overflow-hidden outline-none',
                        mobile
                            ? 'inset-x-0 bottom-0 mx-auto h-[88dvh] w-full max-w-xl rounded-t-sheet shadow-[var(--shadow-sheet)]'
                            : 'rounded-tile'
                    )}
                    style={{ ...panelStyle, background: BACKSIDE_BG, ...(mobile ? null : { boxShadow: POPOVER_SHADOW }) }}
                    data-orb-panel={mobile ? 'sheet' : 'popover'}
                >
                    <DialogPrimitive.Title className="sr-only">{t('companion.stats.title')}</DialogPrimitive.Title>
                    {mobile ? (
                        <div
                            data-orb-grabber
                            className="flex h-6 shrink-0 cursor-grab touch-none items-center justify-center"
                            onPointerDown={onGrabDown}
                            onPointerMove={onGrabMove}
                            onPointerUp={onGrabUp}
                            onPointerCancel={onGrabUp}
                        >
                            <span className="h-1 w-9 rounded-full bg-[var(--xiaoha-grabber)]" aria-hidden />
                        </div>
                    ) : null}
                    <div className={cn('xiaoha-panel-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-6', !mobile && 'pt-3')}>
                        <StatusView log={journal} close={close} />
                    </div>
                    {/* The way into a call: the brain room page (Gemini cerebellum + HAQI brain). */}
                    <div className="shrink-0 px-6 pt-2 pb-[max(16px,env(safe-area-inset-bottom))]">
                        <button type="button" data-orb-call
                            className="flex h-12 w-full items-center justify-center gap-2 rounded-full text-[15px] font-medium"
                            style={{ color: BACKSIDE_ACCENT, background: 'rgba(98,230,211,.12)', boxShadow: 'inset 0 0 0 0.5px rgba(98,230,211,.32)' }}
                            onClick={() => { setOpen(false); void navigate({ to: '/companion' }) }}>
                            <MicIcon className="h-5 w-5" />{t('companion.call')}
                        </button>
                    </div>
                </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
    )
}
