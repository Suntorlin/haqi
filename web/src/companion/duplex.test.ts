import { describe, it, expect, vi } from 'vitest'
import { SentenceGate, downsample, wav } from './duplex'

function setup() {
    const began = vi.fn()
    const failed = vi.fn()
    const commit = vi.fn()
    const caption = vi.fn()
    const input: { accept: (s: string) => void; signal: AbortSignal; size: number }[] = []
    const gate = new SentenceGate({
        began, failed, commit, caption,
        transcribe: (blob, signal) => new Promise<string>(accept => input.push({ signal, accept, size: blob.size }))
    })
    function feed(frames: number, loud = false, playing = false) {
        for (let i = 0; i < frames; i++) gate.push(new Int16Array(320).fill(loud ? 3200 : 0), playing)
    }
    return { began, failed, commit, input, gate, feed, caption }
}

describe('duplex voice boundary', () => {
    it('transcribes on a short pause and releases complete read-only questions when ready', async () => {
        const { feed, input, commit } = setup()
        feed(20, true)
        feed(16)
        expect(input).toHaveLength(1)
        input[0].accept('我现在有什么要处理的事情吗？')
        await Promise.resolve()
        feed(13)
        expect(commit).not.toHaveBeenCalled()
        feed(1)
        expect(commit).toHaveBeenCalledExactlyOnceWith('我现在有什么要处理的事情吗？')
    })

    it.each(['我想知道的是，', '先帮我', '把第二个员工暂停一下。', '创建任务，整理文档。', '确认。'])(
        'only captions an unfinished or actionable phrase: %s', async words => {
            const { feed, input, commit, caption } = setup()
            feed(20, true)
            feed(50)
            input[0].accept(words)
            await Promise.resolve()
            expect(caption).toHaveBeenLastCalledWith(words)
            feed(49)
            expect(commit).not.toHaveBeenCalled()
            feed(6, true)
            expect(caption).toHaveBeenLastCalledWith('')
            feed(100)
            input[1].accept(words + '先别动。')
            await Promise.resolve()
            expect(commit).toHaveBeenCalledExactlyOnceWith(words + '先别动。')
        })
    it('withholds the audio until local recognition has cleared the full utterance', async () => {
        const commit = vi.fn(), submit = vi.fn()
        let accept!: (value: string) => void
        const gate = new SentenceGate({ began: vi.fn(), failed: vi.fn(), commit,
            transcribe: () => new Promise(resolve => { accept = resolve }),
            trial: { eligible: words => words === '天气', submit } })
        for (let i = 0; i < 6; i++) gate.push(new Int16Array(320).fill(3200), false)
        for (let i = 0; i < 40; i++) gate.push(new Int16Array(320), false)
        expect(submit).not.toHaveBeenCalled()
        accept('天气')
        await Promise.resolve()
        expect(commit).not.toHaveBeenCalled()
        expect(submit).toHaveBeenCalledExactlyOnceWith('天气', expect.any(Array))
        // Only the exact frames passed to local recognition can leave.
        expect(submit.mock.calls[0][1]).toHaveLength(6 + 16)
        gate.close()
    })
    it('starts an early local guess but cancels it on continuing speech and backs off', async () => {
        const { feed, input, commit, gate } = setup()
        feed(90, true)
        feed(12)
        expect(input).toHaveLength(1)
        feed(24, true)
        expect(input[0].signal.aborted).toBe(true)
        input[0].accept('前半句')
        feed(15)
        expect(input).toHaveLength(1)
        feed(1)
        expect(input).toHaveLength(2)
        expect(input[1].size).toBeGreaterThan(input[0].size)
        input[1].accept('说完了吗？')
        await Promise.resolve()
        feed(14)
        expect(commit).toHaveBeenCalledExactlyOnceWith('说完了吗？')
        gate.close()
    })
    it('releases a complete time question but holds a time or a requested reminder', async () => {
        for (const [words, wait] of [
            ['过二十分钟是几点几分？', 30], ['明天下午三点', 100], ['提醒我下午三点开会还要多久？', 100]
        ] as const) {
            const { feed, input, commit, gate } = setup()
            feed(20, true)
            feed(wait - 1)
            input[0].accept(words)
            await Promise.resolve()
            expect(commit).not.toHaveBeenCalled()
            feed(1)
            expect(commit).toHaveBeenCalledExactlyOnceWith(words)
            gate.close()
        }
    })
    it('never falls through to the trial if dictation fails or a work request is recognized', async () => {
        const commit = vi.fn(), submit = vi.fn(), failed = vi.fn()
        const gate = new SentenceGate({ began: vi.fn(), failed, commit,
            transcribe: vi.fn().mockRejectedValueOnce(Error()).mockResolvedValueOnce('查看会话'),
            trial: { eligible: words => !words.includes('会话'), submit } })
        for (let j = 0; j < 2; j++) {
            for (let i = 0; i < 6; i++) gate.push(new Int16Array(320).fill(3200), false)
            for (let i = 0; i < 100; i++) gate.push(new Int16Array(320), false)
            await Promise.resolve()
            await Promise.resolve()
        }
        expect(failed).toHaveBeenCalledExactlyOnceWith(false)
        expect(commit).toHaveBeenCalledExactlyOnceWith('查看会话')
        expect(submit).not.toHaveBeenCalled()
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
