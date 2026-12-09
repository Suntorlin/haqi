import { describe, expect, it } from 'vitest'
import { createWheelAxisLock, WHEEL_AXIS_QUIET_MS } from './wheelAxis'

/** Feeds events 16 ms apart; returns the sideways travel let through to the pager. */
function run(events: Array<[number, number]>, start = 0) {
    const lock = createWheelAxisLock()
    let passed = 0
    let t = start
    const axes: Array<string | null> = []
    for (const [dx, dy] of events) {
        const step = lock.feed(dx, dy, t)
        for (const e of step.release) passed += e.dx
        axes.push(step.axis)
        t += 16
    }
    return { passed, axes, lock, t }
}

describe('wheel axis lock', () => {
    it('a vertical scroll with a sideways tail never reaches the pager', () => {
        // Trackpad scroll: deltaY decays to 0 before deltaX does; some events are mostly sideways.
        const events: Array<[number, number]> = []
        for (let i = 0; i < 40; i++) {
            const dy = Math.max(0, Math.round(40 * Math.pow(0.9, i)))
            events.push([i % 7 === 3 ? -3 : dy === 0 ? -1 : 0, dy])
        }
        const { passed, axes } = run(events)
        expect(passed).toBe(0)
        expect(axes.at(-1)).toBe('y')
    })

    it('a sideways drift under the decide distance does not move the pages', () => {
        const { passed, axes } = run([[2, 0], [3, 1], [2, 0], [3, 0]])
        expect(passed).toBe(0)
        expect(axes.every((a) => a === null)).toBe(true)
    })

    it('a sideways swipe locks sideways and lets the held events through, so no travel is lost', () => {
        const { passed, axes } = run([[-5, 0], [-6, 1], [-8, 0], [-10, 0], [-12, 0]])
        expect(axes.slice(0, 2)).toEqual([null, null])
        expect(axes.at(-1)).toBe('x')
        expect(passed).toBe(-41)
    })

    it('a stream locked vertical stays vertical until the wheel is quiet, then a sideways swipe flips again', () => {
        const lock = createWheelAxisLock()
        expect(lock.feed(0, 20, 0).axis).toBe('y')
        // Mostly sideways events in the same stream: still vertical.
        expect(lock.feed(-30, 0, 16)).toEqual({ axis: 'y', release: [] })
        expect(lock.axis(20)).toBe('y')
        const later = 16 + WHEEL_AXIS_QUIET_MS + 1
        expect(lock.axis(later)).toBeNull()
        const step = lock.feed(-30, 0, later)
        expect(step.axis).toBe('x')
        expect(step.release).toEqual([{ dx: -30, t: later }])
    })

    it('a diagonal stream counts as vertical', () => {
        const { passed, axes } = run([[-8, 7], [-8, 7]])
        expect(axes.at(-1)).toBe('y')
        expect(passed).toBe(0)
    })
})
