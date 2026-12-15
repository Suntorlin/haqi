import { describe, it, expect, vi } from 'vitest'
import { SentenceGate, downsample, wav } from './duplex'

function setup() {
    const began = vi.fn()
    const failed = vi.fn()
    const commit = vi.fn()
    const input: { accept: (s: string) => void; signal: AbortSignal; size: number }[] = []
    const gate = new SentenceGate({
        began, failed, commit,
        transcribe: (blob, signal) => new Promise<string>(accept => input.push({ signal, accept, size: blob.size }))
    })
    function feed(frames: number, loud = false, playing = false) {
        for (let i = 0; i < frames; i++) gate.push(new Int16Array(320).fill(loud ? 3200 : 0), playing)
    }
    return { began, failed, commit, input, gate, feed }
}

describe('duplex voice boundary', () => {
    it('closes the isolated trial turn after 700 ms of silence without a local transcript', () => {
        const commit = vi.fn()
        const gate = new SentenceGate({ began: vi.fn(), failed: vi.fn(), commit })
        for (let i = 0; i < 6; i++) gate.push(new Int16Array(320).fill(3200), false)
        for (let i = 0; i < 34; i++) gate.push(new Int16Array(320), false)
        expect(commit).not.toHaveBeenCalled()
        gate.push(new Int16Array(320), false)
        expect(commit).toHaveBeenCalledExactlyOnceWith('')
        gate.close()
    })
    it.each([900, 1300, 1600])('keeps both clauses across a %d ms pause, even with fast recognition', async ms => {
        const { feed, began, input, commit } = setup()
        feed(20)
        feed(30, true)
        feed(ms / 20)
        input[0].accept('暂停第二位')
        await Promise.resolve()
        expect(commit).not.toHaveBeenCalled()
        feed(20, true)
        expect(input[0].signal.aborted).toBe(true)
        feed(100)
        input[1].accept('暂停第二位，不对，第三位，先别动。')
        await Promise.resolve()
        expect(began).toHaveBeenCalledOnce()
        expect(input[1].size).toBeGreaterThan(input[0].size)
        expect(commit).toHaveBeenCalledOnce()
        expect(commit).toHaveBeenCalledWith('暂停第二位，不对，第三位，先别动。')
    })
    it('discards stale transcripts and closes the microphone state', async () => {
        const { feed, input, commit, gate } = setup()
        feed(15, true)
        feed(120)
        feed(20, true)
        feed(100)
        input[0].accept('old')
        gate.close()
        input[1].accept('new')
        await Promise.resolve()
        expect(commit).not.toHaveBeenCalled()
        expect(input.every(x => x.signal.aborted)).toBe(true)
    })
    it('needs sustained barge-in speech, keeps a pre-roll, and never submits an overlong utterance', () => {
        const { feed, began, failed, commit } = setup()
        feed(15)
        feed(7, true, true)
        expect(began).not.toHaveBeenCalled()
        feed(1, true, true)
        expect(began.mock.calls[0][0].length).toBe(22)
        feed(1480, true)
        expect(failed).toHaveBeenCalledWith(true)
        expect(commit).not.toHaveBeenCalled()
    })
    it('sends 16 kHz mono and a complete wave header for short and long recordings', () => {
        for (const rate of [44100, 48000]) {
            const samples = downsample(new Float32Array(rate / 50).fill(.5), rate)
            expect(samples.length).toBe(320)
            expect(samples[1]).toBeGreaterThanOrEqual(16383)
            const blob = wav([samples, samples])
            expect(blob.type).toBe('audio/wav')
            expect(blob.size).toBe(44 + 1280)
        }
    })
})
