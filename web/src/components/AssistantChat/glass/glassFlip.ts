/**
 * Liquid-glass page flip for 一问一页: joins the gesture engine (glassPager), the page pictures (snapshot)
 * and the WebGL layer (glassRenderer) to the Swiper strip. No React here; TurnPages creates one controller
 * while the 液态玻璃翻页 setting is on and disposes it when the setting goes off.
 *
 * At rest the reader sees the real DOM (select text, links, notes, scroll inside the page) and the canvas is
 * hidden. While the page moves, one canvas over the pager draws the page on top and the page below with the
 * glass edge. The Swiper strip follows the same position under the canvas, so when the canvas hides (or
 * cannot draw) the DOM is already where it should be: the plain sliding pager.
 *
 * Bounds that matter for memory and layers (the reason the stacked-parallax version was reverted):
 * - one canvas, one WebGL context, at most 3 textures (current page and its two neighbours);
 * - at most 3 page pictures in memory, for the page at rest and its neighbours;
 * - no per-page CSS 3D layer.
 *
 * Failures never reach the reader: no WebGL, a lost context or a failed picture leaves the canvas hidden and
 * the strip slides as plain DOM.
 */
import { createGlassPager, type GlassPager, type GlassPagerState, type MoveResult } from '@/components/AssistantChat/glassPager'
import { createGlassRenderer, type GlassRenderer, type GlassUnavailableReason } from '@/components/AssistantChat/glass/glassRenderer'
import { snapshotSection, type SnapshotMethod } from '@/components/AssistantChat/glass/snapshot'

/** The part of Swiper the controller uses. */
export type GlassFlipStrip = {
    width: number
    activeIndex: number
    allowTouchMove: boolean
    setTransition: (ms: number) => void
    setTranslate: (x: number) => void
    slideTo: (index: number, speed?: number) => void
}

export type GlassFlipOptions = {
    /** The pager element; the canvas goes inside it, over the strip. */
    host: HTMLElement
    strip: GlassFlipStrip
    count: number
    /** The scrolling <section> of a page, or null when it is not in the DOM. */
    sectionOf: (index: number) => HTMLElement | null
    /** The page the pager is heading to changed: the counter follows it at once. */
    onTarget: (index: number) => void
    reducedMotion?: boolean
    /** Debug handle name on window; null for none. */
    debugName?: string | null
}

/** Whether a motion draws glass: decided near its start and kept to its end, so it never pops halfway. */
type Mode = 'idle' | 'glass' | 'dom'

type Picture = { canvas: HTMLCanvasElement; key: string; at: number; method: SnapshotMethod; blurredFrames: number }

export type GlassFlipDebug = {
    enabled: true
    available: boolean
    reason: GlassUnavailableReason | null
    /** Glass strength the engine asks for (0–1), after the fade near whole pages. */
    glass: number
    /** Glass strength of the last frame the renderer drew. */
    rendererGlass: number
    position: number
    target: number
    settled: boolean
    mode: Mode
    canvasVisible: boolean
    textureCount: number
    pictures: number[]
    pictureMethods: string[]
    blurredFrames: number
    snapshotFailures: number
    /** Time of the last pictures (ms), newest last. */
    snapshotMs: number[]
    framesDrawn: number
}

export type GlassFlip = {
    /** `timeStamp`: the wheel event's timeStamp; left out (a frame's forwarded wheel), the time of the call. */
    wheel: (deltaX: number, timeStamp?: number) => void
    key: (delta: -1 | 1) => void
    goTo: (index: number, smooth: boolean) => void
    /** Touch in screen or client coordinates; returns what the gesture became. */
    touchStart: (x: number, y: number) => boolean
    touchMove: (x: number, y: number) => MoveResult
    touchEnd: () => void
    setCount: (count: number) => void
    debug: () => GlassFlipDebug
    dispose: () => void
}

/** Pictures older than this are taken again when the page comes to rest (a running turn keeps writing). */
const PICTURE_MAX_AGE_MS = 20_000
/** Quiet time after the page stops (or the reader scrolls) before pictures are taken. */
const PREFETCH_DELAY_MS = 250
/** How often the pictures are checked against the page while at rest. */
const FRESHNESS_CHECK_MS = 1500

function pictureKey(section: HTMLElement, id: string): string {
    return [id, Math.round(section.scrollTop), section.scrollHeight, section.clientWidth, section.clientHeight].join('|')
}

/** The page under the left edge of the view and how far the next page has come over it (0–1); past the ends, the pull. */
export function splitPosition(position: number, count: number): { base: number; offset: number } {
    const last = Math.max(0, count - 1)
    if (position <= 0) return { base: 0, offset: position }
    if (position >= last) return { base: last, offset: position - last }
    const base = Math.floor(position)
    return { base, offset: position - base }
}

export function createGlassFlip(options: GlassFlipOptions): GlassFlip {
    const { host, strip, sectionOf } = options
    let count = Math.max(1, options.count)
    let width = Math.max(1, host.clientWidth || strip.width)
    let height = Math.max(1, host.clientHeight)

    const pager: GlassPager = createGlassPager({
        count,
        width,
        initial: strip.activeIndex,
        reducedMotion: options.reducedMotion,
    })

    // The strip stops taking touches itself; the engine owns every gesture while the setting is on.
    strip.allowTouchMove = false

    const hostPosition = host.style.position
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative'

    const canvas = document.createElement('canvas')
    canvas.setAttribute('aria-hidden', 'true')
    canvas.dataset.glassFlip = 'canvas'
    Object.assign(canvas.style, {
        position: 'absolute', left: '0', top: '0', width: '100%', height: '100%',
        // Hidden by opacity, not display: the first time a WebGL canvas enters the page the browser builds its
        // layer (~130 ms in Chrome headless), and that must not land on the first frame of a swipe.
        zIndex: '3', pointerEvents: 'none', opacity: '0',
    } satisfies Partial<CSSStyleDeclaration>)
    host.appendChild(canvas)

    let disposed = false
    let renderer: GlassRenderer | null = null
    try {
        renderer = createGlassRenderer(canvas, {
            onUnavailable: () => { hideCanvas(); canvas.style.display = 'none'; if (mode === 'glass') mode = 'dom' },
            onRestored: () => { canvas.style.display = 'block'; pictures.clear(); schedulePrefetch() },
        })
        renderer.resize(width, height)
    } catch {
        renderer = null
    }

    const pictures = new Map<number, Picture>()
    const inflight = new Set<number>()
    let snapshotFailures = 0
    const snapshotMs: number[] = []
    let framesDrawn = 0
    let restIndex = pager.state().target
    let lastTarget = restIndex
    let mode: Mode = 'idle'
    let canvasVisible = false
    let raf = 0
    let prefetchTimer = 0

    const available = () => Boolean(renderer && renderer.available)

    function showCanvas() {
        if (!canvasVisible) { canvas.style.opacity = '1'; canvasVisible = true }
    }
    function hideCanvas() {
        if (canvasVisible) { canvas.style.opacity = '0'; canvasVisible = false }
    }

    /* ---- pictures */

    function keep(index: number): boolean {
        return Math.abs(index - restIndex) <= 1
    }

    function prune() {
        for (const index of [...pictures.keys()]) if (!keep(index)) pictures.delete(index)
    }

    function fresh(index: number): boolean {
        const pic = pictures.get(index)
        const section = sectionOf(index)
        return Boolean(pic && section && pic.key === pictureKey(section, section.dataset.turnId ?? ''))
    }

    async function take(index: number): Promise<void> {
        if (disposed || inflight.has(index) || !available()) return
        const section = sectionOf(index)
        if (!section || section.clientWidth === 0) return
        const key = pictureKey(section, section.dataset.turnId ?? '')
        inflight.add(index)
        const started = performance.now()
        try {
            const result = await snapshotSection(section, {
                pixelRatio: renderer?.pixelRatio() ?? 1,
                width,
                height,
            })
            if (disposed || !keep(index)) return
            if (!result) { snapshotFailures += 1; pictures.delete(index); return }
            pictures.set(index, { canvas: result.canvas, key, at: Date.now(), method: result.method, blurredFrames: result.blurredFrames })
            snapshotMs.push(Math.round(performance.now() - started))
            if (snapshotMs.length > 20) snapshotMs.shift()
            warm()
        } catch {
            snapshotFailures += 1
            pictures.delete(index)
        } finally {
            inflight.delete(index)
        }
    }

    /** Pictures for the page at rest and its neighbours: only the stale or old ones are taken again. */
    function refresh(maxAge: number) {
        prune()
        const now = Date.now()
        for (const index of [restIndex, restIndex + 1, restIndex - 1]) {
            if (index < 0 || index >= count) continue
            const pic = pictures.get(index)
            if (pic && fresh(index) && now - pic.at < maxAge) continue
            void take(index)
        }
    }

    /**
     * Uploads the pictures of the page at rest and its neighbours, and draws one frame on the hidden canvas.
     * The first upload and the first draw are the slow part (shader set-up, texture copy); doing them at rest
     * keeps the first frame of a swipe as fast as the others.
     */
    function warm() {
        if (disposed || !renderer || !available() || raf || !pager.state().settled) return
        const cur = pictures.get(restIndex)?.canvas ?? null
        if (!cur) return
        const prev = pictures.get(restIndex - 1)?.canvas ?? null
        const next = pictures.get(restIndex + 1)?.canvas ?? null
        if (renderer.setTextures(prev, cur, next)) renderer.render(0, 0)
    }

    /** Neighbours with no picture yet: taken at once, so a swipe right after a stop still gets glass. */
    function takeMissing() {
        prune()
        for (const index of [restIndex - 1, restIndex + 1, restIndex]) {
            if (index >= 0 && index < count && !pictures.has(index)) void take(index)
        }
    }

    function schedulePrefetch() {
        window.clearTimeout(prefetchTimer)
        prefetchTimer = window.setTimeout(() => {
            if (disposed || !pager.state().settled) return
            const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback
            if (idle) idle(() => { if (!disposed && pager.state().settled) refresh(PICTURE_MAX_AGE_MS) }, { timeout: 500 })
            else refresh(PICTURE_MAX_AGE_MS)
        }, PREFETCH_DELAY_MS)
    }

    /* ---- frames */

    function startMotion() {
        if (mode !== 'idle') return
        window.clearTimeout(prefetchTimer)
        if (!available()) { mode = 'dom'; return }
        const needed = [restIndex - 1, restIndex, restIndex + 1].filter((i) => i >= 0 && i < count)
        // Pictures are taken only at rest: cloning a page blocks the main thread, and a swipe must move at once.
        // A page that changed since its picture slides as plain DOM this time.
        mode = needed.every((i) => fresh(i)) ? 'glass' : 'dom'
    }

    function draw(st: GlassPagerState): boolean {
        if (!renderer || !available()) return false
        const { base, offset } = splitPosition(st.position, count)
        const cur = pictures.get(base)?.canvas ?? null
        if (!cur || !fresh(base)) return false
        const hasNext = base + 1 < count
        const next = hasNext ? pictures.get(base + 1)?.canvas ?? null : null
        if (offset > 0 && hasNext && !next) return false
        const prev = base > 0 ? pictures.get(base - 1)?.canvas ?? null : null
        if (!renderer.setTextures(prev, cur, next)) return false
        if (!renderer.render(offset, st.glass)) return false
        framesDrawn += 1
        return true
    }

    function apply(st: GlassPagerState) {
        strip.setTransition(0)
        strip.setTranslate(-st.position * width)
        if (st.target !== lastTarget) {
            lastTarget = st.target
            options.onTarget(st.target)
        }
        if (mode === 'glass') {
            if (draw(st)) showCanvas()
            else { hideCanvas(); mode = 'dom' }
        } else hideCanvas()
    }

    function settle(st: GlassPagerState) {
        hideCanvas()
        mode = 'idle'
        const index = Math.round(st.position)
        restIndex = index
        if (strip.activeIndex !== index) strip.slideTo(index, 0)
        else { strip.setTransition(0); strip.setTranslate(-index * width) }
        // React mounts the new neighbour pages on this render; take their pictures on the next frame.
        requestAnimationFrame(() => { if (!disposed && pager.state().settled) takeMissing() })
        schedulePrefetch()
    }

    function frame() {
        raf = 0
        if (disposed) return
        const st = pager.tick()
        apply(st)
        if (st.settled) settle(st)
        else raf = requestAnimationFrame(frame)
    }

    function kick() {
        if (disposed) return
        startMotion()
        if (!raf) raf = requestAnimationFrame(frame)
    }

    /* ---- outside events */

    const onScroll = () => { if (pager.state().settled) schedulePrefetch() }
    host.addEventListener('scroll', onScroll, { capture: true, passive: true })

    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
        const w = Math.max(1, host.clientWidth)
        const h = Math.max(1, host.clientHeight)
        if (w === width && h === height) return
        width = w
        height = h
        pager.setWidth(w)
        renderer?.resize(w, h)
        pictures.clear()
        const st = pager.state()
        if (st.settled) { strip.setTransition(0); strip.setTranslate(-Math.round(st.position) * width); schedulePrefetch() }
    }) : null
    observer?.observe(host)

    schedulePrefetch()
    // Frames load and grow after a stop without any scroll: check the pictures now and then while at rest.
    const freshnessTimer = window.setInterval(() => {
        if (disposed || raf || !pager.state().settled || document.hidden) return
        const stale = [restIndex - 1, restIndex, restIndex + 1].some((i) => i >= 0 && i < count && !fresh(i))
        if (stale) schedulePrefetch()
    }, FRESHNESS_CHECK_MS)

    const debugName = options.debugName === undefined ? '__haqiGlass' : options.debugName
    const controller: GlassFlip = {
        wheel: (dx, timeStamp) => { pager.wheel(dx, timeStamp); kick() },
        key: (delta) => { pager.key(delta); kick() },
        goTo: (index, smooth) => {
            if (smooth) { pager.goTo(index); kick(); return }
            if (raf) { cancelAnimationFrame(raf); raf = 0 }
            pager.jump(index)
            const st = pager.state()
            lastTarget = st.target
            settle(st)
        },
        touchStart: (x, y) => {
            const selection = typeof window.getSelection === 'function' ? String(window.getSelection() ?? '').trim() : ''
            if (selection) return false
            const taken = pager.touchStart(x, y)
            // A press during a glide holds the page where it is; keep the frames going.
            if (taken && raf === 0 && !pager.state().settled) kick()
            return taken
        },
        touchMove: (x, y) => {
            const result = pager.touchMove(x, y)
            if (result === 'horizontal' || result === 'vertical') kick()
            return result
        },
        touchEnd: () => { pager.touchEnd(); if (!pager.state().settled) kick() },
        setCount: (n) => {
            const next = Math.max(1, n)
            if (next === count) return
            count = next
            pager.setCount(next)
            prune()
            if (!pager.state().settled) kick()
        },
        debug: () => {
            const st = pager.state()
            return {
                enabled: true,
                available: available(),
                reason: renderer ? renderer.unavailableReason() : 'no-context',
                glass: st.glass,
                rendererGlass: renderer?.glass() ?? 0,
                position: st.position,
                target: st.target,
                settled: st.settled,
                mode,
                canvasVisible,
                textureCount: renderer?.textureCount() ?? 0,
                pictures: [...pictures.keys()].sort((a, b) => a - b),
                pictureMethods: [...pictures.values()].map((p) => p.method),
                blurredFrames: [...pictures.values()].reduce((n, p) => n + p.blurredFrames, 0),
                snapshotFailures,
                snapshotMs: [...snapshotMs],
                framesDrawn,
            }
        },
        dispose: () => {
            if (disposed) return
            disposed = true
            if (raf) cancelAnimationFrame(raf)
            window.clearTimeout(prefetchTimer)
            window.clearInterval(freshnessTimer)
            host.removeEventListener('scroll', onScroll, { capture: true })
            observer?.disconnect()
            try { renderer?.dispose() } catch { /* ignore */ }
            canvas.remove()
            pictures.clear()
            host.style.position = hostPosition
            strip.allowTouchMove = true
            const index = Math.round(pager.state().position)
            try { strip.slideTo(Math.max(0, Math.min(count - 1, index)), 0) } catch { /* ignore */ }
            const w = window as unknown as Record<string, unknown>
            if (debugName && w[debugName] === controller.debug) delete w[debugName]
        },
    }
    if (debugName) (window as unknown as Record<string, unknown>)[debugName] = controller.debug
    return controller
}
