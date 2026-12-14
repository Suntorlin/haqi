import { describe, expect, it, vi } from 'vitest'
import { Embodiment, type DeviceFrame, type MotionReceipt, type Motion } from './device'

describe('embodied output', () => {
    it('projects only expiring display cues and discards stale turns', () => {
        const frames: DeviceFrame[] = []
        const body = new Embodiment({ show: f => frames.push(f) })
        body.project(7, 'listening', 1.3)
        body.project(8, 'thinking', 1)
        body.project(7, 'speaking', 1)
        expect(frames.map(f => [f.turn, f.seq, f.mode, f.level])).toEqual([
            [7, 1, 'listening', 1], [8, 2, 'thinking', 0]
        ])
        expect(frames[0].epoch).toBe(frames[1].epoch)
        expect(Object.keys(frames[0]).sort()).toEqual(['epoch', 'expiresAt', 'level', 'mode', 'seq', 'turn'])
        expect(frames[0].expiresAt).toBeGreaterThan(Date.now())
    })

    it('refuses unpaired or unavailable motion and does not equate acceptance with completion', async () => {
        const signal = new AbortController().signal
        const detached = new Embodiment({ show: vi.fn() })
        expect(await detached.gesture(0, 'nod', signal)).toBe('unavailable')
        const request = vi.fn(async (m: Motion): Promise<MotionReceipt> => ({ ...m, state: 'accepted' }))
        const body = new Embodiment({ show: vi.fn(), arm: { gestures: ['nod'], request } })
        body.project(2, 'idle', 0)
        expect(await body.gesture(2, 'wave', signal)).toBe('unavailable')
        expect(await body.gesture(2, 'nod', signal)).toBe('accepted')
        expect(await body.gesture(2, 'nod', signal)).toBe('unavailable')
        expect(request).toHaveBeenCalledOnce()
    })

    it('never interprets a delayed, mismatched or aborted acknowledgement as motion', async () => {
        let next!: () => void
        const request = vi.fn(async (m: Motion): Promise<MotionReceipt> => ({ ...m, state: 'finished' }))
        const body = new Embodiment({ show: vi.fn(), arm: { gestures: ['nod'], request } })
        const controller = new AbortController()
        const run = (n: number) => {
            body.project(n, 'idle', 0)
            return body.gesture(n, 'nod', controller.signal)
        }
        expect(await run(1)).toBe('finished')
        request.mockImplementationOnce(async m => ({ ...m, epoch: 'wrong', state: 'finished' }))
        expect(await run(2)).toBe('unknown')
        request.mockImplementationOnce(m => new Promise(resolve => { next = () => resolve({ ...m, state: 'finished' }) }))
        const delayed = run(3)
        body.project(4, 'idle', 0)
        next()
        expect(await delayed).toBe('unknown')
        request.mockImplementationOnce(async () => new Promise(() => {}))
        const stopped = run(5)
        controller.abort()
        expect(await stopped).toBe('unknown')
    })
})
