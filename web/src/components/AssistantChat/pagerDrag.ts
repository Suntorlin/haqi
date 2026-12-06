/**
 * Drag that does not come from the pager's own touch handling: a trackpad's two-finger swipe, and
 * swipes the report frame forwards (a frame swallows its pointer events). It moves the pages 1:1
 * while it lasts, then flips or springs back like a finger release.
 */

/** Share of the page width a drag must cover to flip on release (capped in px). */
const FLIP_RATIO = 0.3
const FLIP_MAX_PX = 140
/** A quick flick flips even when short. */
const FLIP_VELOCITY = 450 // px/s
const MIN_FLICK_PX = 24
/** Moving back toward the start this fast cancels the flip. */
const CANCEL_VELOCITY = 300 // px/s
/** Past the first / last page the drag meets resistance (the closer to the page width, the stiffer). */
const RUBBER = 0.55

export function rubberBand(overshoot: number, width: number): number {
    const sign = overshoot < 0 ? -1 : 1
    const d = Math.abs(overshoot)
    return sign * (d * RUBBER * width) / (width + RUBBER * d)
}

/**
 * Which way to go on release. `dx` > 0 drags the content right (toward the previous page);
 * returns -1 (previous), 1 (next) or 0 (stay).
 */
export function decideFlip(dx: number, velocity: number, width: number): -1 | 0 | 1 {
    if (dx === 0) return 0
    // Flung back against the drag: the reader changed their mind.
    if (velocity * dx < 0 && Math.abs(velocity) >= CANCEL_VELOCITY) return 0
    const far = Math.abs(dx) >= Math.min(width * FLIP_RATIO, FLIP_MAX_PX)
    const quick = Math.abs(velocity) >= FLIP_VELOCITY && Math.abs(dx) >= MIN_FLICK_PX
    if (!far && !quick) return 0
    return dx > 0 ? -1 : 1
}

export type DragTarget = {
    /** Current translate of the page strip (0 at the first page, negative after). */
    getTranslate: () => number
    setTranslate: (x: number) => void
    /** Translate range: max is 0 (first page), min is the last page. */
    minTranslate: () => number
    maxTranslate: () => number
    width: () => number
}

/** One drag at a time; `move` takes a delta in px (positive moves the content right). */
export function createDragDriver(target: DragTarget, onRelease: (direction: -1 | 0 | 1) => void) {
    let drag: { base: number; dx: number; v: number; t: number } | null = null
    const place = () => {
        if (!drag) return
        const raw = drag.base + drag.dx
        const max = target.maxTranslate()
        const min = target.minTranslate()
        const x = raw > max ? max + rubberBand(raw - max, target.width()) : raw < min ? min + rubberBand(raw - min, target.width()) : raw
        target.setTranslate(x)
    }
    return {
        active: () => drag !== null,
        begin() {
            drag = { base: target.getTranslate(), dx: 0, v: 0, t: performance.now() }
        },
        move(delta: number) {
            if (!drag) this.begin()
            const d = drag!
            const now = performance.now()
            const dt = Math.max(1, now - d.t)
            // Smoothed velocity: the last few events matter, a single jittery one does not.
            d.v = d.v * 0.6 + (delta / dt) * 1000 * 0.4
            d.t = now
            d.dx += delta
            place()
        },
        end() {
            if (!drag) return
            // A pause before release means no flick.
            const velocity = performance.now() - drag.t > 100 ? 0 : drag.v
            const direction = decideFlip(drag.dx, velocity, target.width())
            drag = null
            onRelease(direction)
        },
        cancel() {
            drag = null
        }
    }
}
