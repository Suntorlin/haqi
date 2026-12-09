import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSessionSidebarWidth } from '@/hooks/useSessionSidebarWidth'
import { useTranslation } from '@/lib/use-translation'

/**
 * Desktop list | content split: resizable list column next to the main pane (WeChat for desktop).
 * Every desktop page with a list uses it (chats, tasks, staff, scheduled, loops, memory), so their list
 * columns share one width (400 at 1280 and up, until the user drags it) and their edges line up.
 *
 * Split transition (Spaces §8), one for every page: the list column's edge moves between full width (`full`),
 * the list width and 0 (list hidden) in --dur-state with --ease-in-out. Only the outer width moves: the list is
 * laid out at its own width and clipped, and the main pane is laid out at its target width and slides with the edge
 * (transform), so no text reflows while it moves. Switching to or from `full` swaps content: the old one leaves in
 * --dur-exit (--ease-in, fade + 8px down), the new one enters in --dur-enter (--ease-out, fade). A new target mid-way
 * turns from where the edge is. Reduced motion: no movement, the new content fades in 220ms. Dragging: no motion.
 */
type DesktopSplit = { listVisible: boolean; onToggleList?: () => void }

const DesktopSplitContext = createContext<DesktopSplit | null>(null)

/**
 * The list column state of the split around this pane. `DesktopPaneHeader` reads it, so every detail
 * pane gets the hide / show list button without each page passing it down.
 */
export function useDesktopSplit(): DesktopSplit | null {
    return useContext(DesktopSplitContext)
}

type Mode = 'full' | 'list' | 'none'

function token(name: string, fallback: string): string {
    if (typeof document === 'undefined') return fallback
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

function ms(value: string): number {
    const n = parseFloat(value)
    return value.endsWith('ms') ? n : value.endsWith('s') ? n * 1000 : n
}

function reducedMotion(): boolean {
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

/** Stops an element's running animations and keeps where they had got to, so the next one starts there. */
function freeze(el: HTMLElement | null): void {
    if (!el?.getAnimations) return
    for (const animation of el.getAnimations()) animation.cancel()
}

export function DesktopSplitView(props: {
    list: ReactNode
    listVisible: boolean
    /** Hide / show the list column; the pane header shows the toggle button when this is set. */
    onToggleList?: () => void
    /** A page that takes the whole width (the workbench overview): the list column opens out to full width under it. */
    full?: ReactNode
    /**
     * Shared head over the list column and the full page (the workbench header and chips, W19): rendered once, it
     * stays put while the split moves and only the bodies below fade. Its width follows the list edge.
     */
    head?: ReactNode
    children: ReactNode
}) {
    const { t } = useTranslation()
    const { sidebarWidth, isResizing, startSidebarResize, resetSidebarWidth } = useSessionSidebarWidth()
    const split = useMemo(() => ({ listVisible: props.listVisible, onToggleList: props.onToggleList }), [props.listVisible, props.onToggleList])
    const containerRef = useRef<HTMLDivElement>(null)
    const asideRef = useRef<HTMLElement>(null)
    const mainRef = useRef<HTMLElement>(null)
    const mainFadeRef = useRef<HTMLDivElement>(null)
    const fullRef = useRef<HTMLDivElement>(null)
    const headRef = useRef<HTMLDivElement>(null)
    const [headHeight, setHeadHeight] = useState(0)
    const hasHead = props.head != null
    useLayoutEffect(() => {
        const head = headRef.current
        if (!head) { setHeadHeight(0); return }
        setHeadHeight(head.offsetHeight)
        if (typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(() => setHeadHeight(head.offsetHeight))
        observer.observe(head)
        return () => observer.disconnect()
    }, [hasHead])

    const isFull = props.full != null
    const mode: Mode = isFull ? 'full' : props.listVisible ? 'list' : 'none'
    const listWidth = props.listVisible ? sidebarWidth : 0
    // The full page stays on screen while it leaves, so the last one is kept until its exit ends.
    const lastFull = useRef<ReactNode>(null)
    if (isFull) lastFull.current = props.full
    const [leaving, setLeaving] = useState(false)
    const fullShown = isFull || leaving

    // Leaving full: keep the full page on screen for its exit. A new full mid-exit cancels it.
    const [prevIsFull, setPrevIsFull] = useState(isFull)
    if (prevIsFull !== isFull) {
        setPrevIsFull(isFull)
        setLeaving(!isFull && !reducedMotion())
    }

    // Where things stood after the last commit, for the start of a move when nothing is running.
    const settled = useRef<{ edge: number; fullShown: boolean } | null>(null)
    const prevMode = useRef<Mode | null>(null)
    useLayoutEffect(() => {
        const container = containerRef.current
        const aside = asideRef.current
        const main = mainRef.current
        const fade = mainFadeRef.current
        const fullPane = fullRef.current
        const head = headRef.current
        const before = prevMode.current
        const was = settled.current
        prevMode.current = mode
        if (!container || !aside || !main || before === null || before === mode || !was) return
        if (isResizing) {
            freeze(aside); freeze(main); freeze(fade); freeze(head)
            return
        }
        const running = (el: HTMLElement | null) => (el?.getAnimations?.().length ?? 0) > 0
        // Where the edge and the panes are right now: mid-way when a move is running, else where they settled.
        const edgeNow = running(aside) ? aside.getBoundingClientRect().width : was.edge
        const fadeNow = running(fade) ? Number(getComputedStyle(fade!).opacity) : before === 'full' ? 0 : 1
        const fullNow = running(fullPane) ? Number(getComputedStyle(fullPane!).opacity) : was.fullShown && before === 'full' ? 1 : 0
        freeze(aside); freeze(main); freeze(fade); freeze(fullPane); freeze(head)

        const swap = before === 'full' || mode === 'full'
        const exit = { duration: ms(token('--dur-exit', '200ms')), easing: token('--ease-in', 'cubic-bezier(.4, 0, 1, 1)') }
        const enter = { duration: ms(token('--dur-enter', '450ms')), easing: token('--ease-out', 'cubic-bezier(.16, 1, .3, 1)') }

        if (reducedMotion()) {
            // No movement: the new content fades in.
            if (swap) (mode === 'full' ? fullPane : fade)?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'linear' })
            return
        }

        const state = { duration: ms(token('--dur-state', '250ms')), easing: token('--ease-in-out', 'cubic-bezier(.45, 0, .25, 1)') }
        const edgeTo = aside.getBoundingClientRect().width
        if (Math.abs(edgeNow - edgeTo) > 0.5) {
            aside.animate?.([{ width: `${edgeNow}px` }, { width: `${edgeTo}px` }], state)
            head?.animate?.([{ width: `${edgeNow}px` }, { width: `${edgeTo}px` }], state)
            // The main pane's left edge is the list edge in every mode, so it slides by the same amount.
            main.animate?.([{ transform: `translateX(${edgeNow - edgeTo}px)` }, { transform: 'translateX(0)' }], state)
        }
        if (!swap) return
        if (mode === 'full') {
            // The right pane leaves, the full page comes in over the opening list column.
            fade?.animate?.([{ opacity: fadeNow, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(8px)' }], { ...exit, fill: 'forwards' })
            fullPane?.animate?.([{ opacity: fullNow }, { opacity: 1 }], enter)
        } else {
            // The full page leaves, the right pane comes in as the edge closes to the list width.
            fade?.animate?.([{ opacity: fadeNow }, { opacity: 1 }], enter)
            const out = fullPane?.animate?.([{ opacity: fullNow, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(8px)' }], { ...exit, fill: 'forwards' })
            if (out) out.onfinish = () => setLeaving(false)
            else setLeaving(false)
        }
    }, [mode, isResizing])

    // Runs after the move above on every commit: remember where this layout settles (its target, not where a running
    // move is), so the next move starts right even when no commit comes after a move ends.
    useLayoutEffect(() => {
        const container = containerRef.current
        if (!container) return
        settled.current = { edge: isFull ? container.clientWidth : listWidth, fullShown: isFull }
    })

    // Layout targets. The main pane keeps its split width even when the full page is up (it waits off to the right),
    // so it never reflows on the way in or out.
    const asideWidth: string = isFull ? '100%' : `${listWidth}px`
    const mainLeft: string = isFull ? '100%' : `${listWidth}px`
    const mainWidth = `calc(100% - ${listWidth}px)`

    return (
        <DesktopSplitContext.Provider value={split}>
            <div ref={containerRef} className="relative h-full min-h-0 overflow-hidden">
                <aside
                    ref={asideRef}
                    inert={mode !== 'list'}
                    className="absolute inset-y-0 left-0 z-10 bg-[var(--social-canvas)] after:pointer-events-none after:absolute after:inset-y-0 after:right-0 after:w-px after:bg-[var(--social-border)]"
                    style={{ width: asideWidth }}
                >
                    <div className="absolute bottom-0 left-0 overflow-hidden" style={{ width: '100%', top: headHeight }}>
                        <div className="flex h-full flex-col" style={{ width: sidebarWidth }}>
                            {props.list}
                        </div>
                    </div>
                    {mode === 'list' ? (
                        <div
                            className="group absolute inset-y-0 -right-[5px] z-20 w-[9px] cursor-col-resize"
                            role="separator"
                            aria-orientation="vertical"
                            aria-label={t('sessions.sidebar.resize')}
                            title={t('sessions.sidebar.resize')}
                            onPointerDown={startSidebarResize}
                            onDoubleClick={resetSidebarWidth}
                        >
                            <div
                                className={`absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 transition-colors ${isResizing ? 'bg-[var(--social-fg-subtle)]' : 'bg-transparent group-hover:bg-[var(--social-border)]'}`}
                            />
                        </div>
                    ) : null}
                </aside>
                <main
                    ref={mainRef}
                    inert={isFull}
                    className="absolute inset-y-0 flex flex-col bg-[var(--social-canvas)]"
                    style={{ left: mainLeft, width: mainWidth }}
                >
                    <div ref={mainFadeRef} className="flex min-h-0 flex-1 flex-col">
                        <div className="min-h-0 flex-1">
                            {props.children}
                        </div>
                    </div>
                </main>
                {hasHead ? (
                    <div
                        ref={headRef}
                        inert={mode === 'none'}
                        className={`absolute left-0 top-0 z-30 flex flex-col overflow-hidden bg-[var(--social-canvas)] ${isFull ? '' : 'after:pointer-events-none after:absolute after:inset-y-0 after:right-0 after:w-px after:bg-[var(--social-border)]'}`}
                        style={{ width: asideWidth }}
                    >
                        {props.head}
                    </div>
                ) : null}
                {fullShown ? (
                    <div
                        ref={fullRef}
                        inert={!isFull}
                        className="absolute inset-x-0 bottom-0 z-20 bg-[var(--social-canvas)]"
                        style={{ top: headHeight, ...(isFull ? {} : { pointerEvents: 'none' as const }) }}
                    >
                        {props.full ?? lastFull.current}
                    </div>
                ) : null}
            </div>
        </DesktopSplitContext.Provider>
    )
}
