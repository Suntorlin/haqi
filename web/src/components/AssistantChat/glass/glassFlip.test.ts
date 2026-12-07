import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGlassFlip, splitPosition, type GlassFlipStrip } from './glassFlip'

function makeStrip(index = 0): GlassFlipStrip & { translates: number[] } {
    const strip = {
        width: 400,
        activeIndex: index,
        allowTouchMove: true,
        translates: [] as number[],
        setTransition: () => {},
        setTranslate: (x: number) => { strip.translates.push(x) },
        slideTo: (i: number) => { strip.activeIndex = i; strip.translates.push(-i * 400) },
    }
    return strip
}

function makeHost(): HTMLElement {
    const host = document.createElement('div')
    Object.defineProperty(host, 'clientWidth', { value: 400 })
    Object.defineProperty(host, 'clientHeight', { value: 700 })
    document.body.appendChild(host)
    return host
}

/** jsdom has no WebGL: the controller must fall back to the plain sliding strip. */
describe('glassFlip without WebGL', () => {
    afterEach(() => {
        vi.useRealTimers()
        document.body.innerHTML = ''
    })

    it('splits a position into the page below and the offset', () => {
        expect(splitPosition(2.25, 5)).toEqual({ base: 2, offset: 0.25 })
        expect(splitPosition(3, 5)).toEqual({ base: 3, offset: 0 })
        expect(splitPosition(-0.1, 5)).toEqual({ base: 0, offset: -0.1 })
        expect(splitPosition(4.2, 5).base).toBe(4)
        expect(splitPosition(4.2, 5).offset).toBeCloseTo(0.2)
    })

    it('takes the touches from the strip, adds one hidden canvas, and cleans up', () => {
        const host = makeHost()
        const strip = makeStrip(2)
        const flip = createGlassFlip({ host, strip, count: 5, sectionOf: () => null, onTarget: () => {}, debugName: null })
        expect(strip.allowTouchMove).toBe(false)
        const canvases = host.querySelectorAll('canvas')
        expect(canvases).toHaveLength(1)
        expect((canvases[0] as HTMLCanvasElement).style.opacity).toBe('0')
        expect(flip.debug()).toMatchObject({ available: false, textureCount: 0, position: 2, settled: true })
        flip.dispose()
        expect(host.querySelector('canvas')).toBeNull()
        expect(strip.allowTouchMove).toBe(true)
    })

    it('a key flip slides the strip to a whole page, follows the target, never shows the canvas', async () => {
        const host = makeHost()
        const strip = makeStrip(0)
        const targets: number[] = []
        const flip = createGlassFlip({ host, strip, count: 5, sectionOf: () => null, onTarget: (i) => targets.push(i), debugName: '__glassTest' })
        expect(typeof (window as unknown as Record<string, unknown>).__glassTest).toBe('function')
        flip.key(1)
        flip.key(1)
        await new Promise((r) => setTimeout(r, 1200))
        const d = flip.debug()
        expect(d.position).toBe(2)
        expect(d.settled).toBe(true)
        expect(d.glass).toBe(0)
        expect(d.canvasVisible).toBe(false)
        expect(targets.at(-1)).toBe(2)
        expect(strip.activeIndex).toBe(2)
        expect(strip.translates.at(-1)).toBe(-800)
        flip.dispose()
        expect((window as unknown as Record<string, unknown>).__glassTest).toBeUndefined()
    })

    it('a jump stands on the page at once', () => {
        const host = makeHost()
        const strip = makeStrip(0)
        const flip = createGlassFlip({ host, strip, count: 5, sectionOf: () => null, onTarget: () => {}, debugName: null })
        flip.goTo(4, false)
        expect(flip.debug()).toMatchObject({ position: 4, settled: true })
        expect(strip.activeIndex).toBe(4)
        flip.dispose()
    })
})
