/**
 * The glass layer comes off after a gesture that springs back or is let go, and stays off while the page has not
 * moved. WebGL and page pictures are faked: jsdom has neither.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('./glassRenderer', () => ({
    glassLookFor: () => ({}),
    createGlassRenderer: () => {
        let glass = 0
        return {
            available: true,
            unavailableReason: () => null,
            setTextures: () => true,
            render: (_p: number, g: number) => { glass = g; return true },
            resize: () => 1,
            setLook: () => {},
            look: () => ({}),
            pixelRatio: () => 1,
            textureCount: () => 3,
            glass: () => glass,
            dispose: () => {},
        }
    },
}))
vi.mock('./snapshot', () => ({
    effectiveBackground: () => '#ffffff',
    snapshotSection: async () => ({ canvas: document.createElement('canvas'), method: 'painter', blurredFrames: 0 }),
}))

import { atRest, createGlassFlip, type GlassFlipStrip } from './glassFlip'

function makeStrip(index: number): GlassFlipStrip {
    const strip: GlassFlipStrip = {
        width: 400,
        activeIndex: index,
        allowTouchMove: true,
        setTransition: () => {},
        setTranslate: () => {},
        slideTo: (i: number) => { strip.activeIndex = i },
    }
    return strip
}

function setup(staleTouchMs?: number) {
    const host = document.createElement('div')
    Object.defineProperty(host, 'clientWidth', { value: 400 })
    Object.defineProperty(host, 'clientHeight', { value: 700 })
    document.body.appendChild(host)
    const sections = Array.from({ length: 5 }, (_, i) => {
        const section = document.createElement('section')
        section.dataset.turnId = `t${i}`
        Object.defineProperty(section, 'clientWidth', { value: 400 })
        Object.defineProperty(section, 'clientHeight', { value: 700 })
        section.appendChild(document.createElement('p'))
        host.appendChild(section)
        return section
    })
    const flip = createGlassFlip({ host, strip: makeStrip(2), count: 5, sectionOf: (i) => sections[i] ?? null, onTarget: () => {}, debugName: null, staleTouchMs })
    const canvas = host.querySelector('canvas') as HTMLCanvasElement
    return { flip, canvas }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Waits until the pictures of the page and its neighbours are taken (they are taken after a quiet 250 ms). */
async function ready(flip: ReturnType<typeof createGlassFlip>) {
    for (let i = 0; i < 60 && flip.debug().pictures.length < 3; i++) await wait(25)
    expect(flip.debug().pictures).toEqual([1, 2, 3])
}

afterEach(() => {
    document.body.innerHTML = ''
})

describe('atRest', () => {
    it('is true on a whole page with almost no glass, false once the page moved or glass shows', () => {
        expect(atRest({ position: 2, glass: 0 }, 400)).toBe(true)
        expect(atRest({ position: 2.004, glass: 0.01 }, 400)).toBe(true)
        expect(atRest({ position: 2.02, glass: 0 }, 400)).toBe(false)
        expect(atRest({ position: 2, glass: 0.2 }, 400)).toBe(false)
    })
})

describe('glass layer after a cancelled gesture', () => {
    it('a sideways trackpad swipe under the flip threshold shows glass, springs back, and takes the layer off', async () => {
        const { flip, canvas } = setup()
        await ready(flip)
        let seen = false
        // Slow: 4 events of 4 px, 40 ms apart (100 px/s, 16 px), well under the flip distance and speed.
        for (let i = 0; i < 4; i++) {
            flip.wheel(4)
            await wait(40)
            seen ||= flip.debug().canvasVisible
        }
        expect(seen).toBe(true)
        await wait(900)
        const d = flip.debug()
        expect(d).toMatchObject({ position: 2, settled: true, mode: 'idle', canvasVisible: false })
        expect(canvas.style.opacity).toBe('0')
        flip.dispose()
    })

    it('a finger that lets go before the flip point takes the layer off', async () => {
        const { flip, canvas } = setup()
        await ready(flip)
        expect(flip.touchStart(200, 300)).toBe(true)
        // Slow and short: 20 px over 300 ms, then a pause, so the release is neither far nor quick.
        expect(flip.touchMove(190, 300)).toBe('horizontal')
        await wait(150)
        expect(flip.touchMove(180, 301)).toBe('horizontal')
        await wait(150)
        expect(flip.debug().canvasVisible).toBe(true)
        flip.touchEnd()
        await wait(900)
        expect(flip.debug()).toMatchObject({ position: 2, settled: true, canvasVisible: false })
        expect(canvas.style.opacity).toBe('0')
        flip.dispose()
    })

    it('a touch whose end never comes is let go, and the layer comes off', async () => {
        const { flip, canvas } = setup(300)
        await ready(flip)
        flip.touchStart(200, 300)
        flip.touchMove(190, 300)
        await wait(150)
        flip.touchMove(180, 300)
        await wait(40)
        expect(flip.debug().canvasVisible).toBe(true)
        await wait(1300)
        expect(flip.debug()).toMatchObject({ position: 2, settled: true, canvasVisible: false })
        expect(canvas.style.opacity).toBe('0')
        flip.dispose()
    })

    it('a vertical finger move never shows the layer', async () => {
        const { flip } = setup()
        await ready(flip)
        flip.touchStart(200, 300)
        expect(flip.touchMove(202, 260)).toBe('vertical')
        let seen = false
        for (let i = 0; i < 10; i++) { await wait(16); seen ||= flip.debug().canvasVisible }
        expect(seen).toBe(false)
        flip.touchEnd()
        expect(flip.debug()).toMatchObject({ position: 2, settled: true })
        flip.dispose()
    })
})
