import type { CompanionReply, CompanionDecision } from '@hapi/protocol'
import { Dialog } from '@/components/ui/dialog'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/lib/i18n-context'
import { VoiceRoom } from './VoiceCompanion'
import { capture, speak } from './audio'

vi.mock('./audio', async (importOriginal) => ({
    ...await importOriginal<typeof import('./audio')>(),
    capture: vi.fn(),
    speak: vi.fn()
}))

function setup(standalone = false) {
    const api = {
        resolveCompanion: vi.fn(async (_input: CompanionDecision, _signal: AbortSignal): Promise<CompanionReply> => ({ text: '未提交' })),
        askCompanion: vi.fn(async (_question: string, _history: { question: string; reply: string }[], _signal: AbortSignal): Promise<CompanionReply> => ({ text: '自然对话回答' })),
        getTasks: vi.fn(async () => ({ tasks: [] })),
        getSessions: vi.fn(async () => ({ sessions: [] })),
        getTask: vi.fn(async () => { throw Error() }),
        getSession: vi.fn(async () => { throw Error() }),
        getDictationStatus: vi.fn(async () => ({ available: true })),
        transcribeAudio: vi.fn(async () => ({ text: '现在有多少个会话在工作？' }))
    }
    const room = <VoiceRoom api={api} scope={{ kind: 'overview' }} standalone={standalone} close={vi.fn()} />
    const view = render(<I18nProvider>{standalone ? room : <Dialog open>{room}</Dialog>}</I18nProvider>)
    return { api, view }
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
beforeEach(() => {
    localStorage.setItem('hapi-lang', 'zh-CN')
    vi.mocked(capture).mockResolvedValue(new Blob(['audio']))
    vi.mocked(speak).mockResolvedValue(undefined)
})
afterEach(() => {
    cleanup()
    localStorage.clear()
    vi.resetAllMocks()
})

describe('voice interaction', () => {
    it('shows the same H01 without WebGL on the standalone page; touching its face never starts a query or a recording', () => {
        const { api } = setup(true)
        expect(screen.getByRole('main')).toBeVisible()
        const face = screen.getByRole('button', { name: '查看小哈的语音状态' })
        expect(face).toHaveAttribute('data-renderer', '2d')
        fireEvent.click(face)
        expect(face).toHaveAttribute('aria-pressed', 'true')
        expect(face).toHaveTextContent('等你开口')
        click('显示小哈的表情')
        expect(face).toHaveAttribute('aria-pressed', 'false')
        expect(capture).not.toHaveBeenCalled()
        expect(api.getSessions).not.toHaveBeenCalled()
        expect(api.getDictationStatus).not.toHaveBeenCalled()
    })
    it('changes face on mic readiness and actual speech start, then rests on interruption', async () => {
        let finish!: () => void
        let start!: () => void
        let end!: () => void
        vi.mocked(capture).mockImplementationOnce(async (_signal, ready, meter) => {
            return new Promise<Blob>(resolve => {
                finish = () => resolve(new Blob(['voice']))
                ready(finish)
                meter(0.8)
            })
        })
        vi.mocked(speak).mockImplementationOnce(async (_text, _signal, onStart) => {
            start = onStart
            await new Promise<void>(resolve => { end = resolve })
        })
        setup()
        const face = screen.getByRole('button', { name: '查看小哈的语音状态' })
        click('开始说话')
        await waitFor(() => expect(face).toHaveAttribute('data-h01', 'listening'))
        click('说完了')
        await waitFor(() => expect(speak).toHaveBeenCalledOnce())
        expect(face).toHaveAttribute('data-h01', 'thinking')
        act(() => start())
        expect(face).toHaveAttribute('data-h01', 'speaking')
        click('停止朗读')
        expect(face).toHaveAttribute('data-h01', 'idle')
        await act(async () => end())
        expect(face).toHaveAttribute('data-h01', 'idle')
    })
    it('never records on open; a spoken query fetches current state and speaks once', async () => {
        const { api } = setup()
        expect(capture).not.toHaveBeenCalled()
        click('开始说话')
        expect(await screen.findByText(/0 个在线会话/)).toBeVisible()
        expect(api.transcribeAudio).toHaveBeenCalledOnce()
        expect(api.getSessions).toHaveBeenCalledOnce()
        expect(speak).toHaveBeenCalledOnce()
        expect(vi.mocked(speak).mock.calls[0][0]).toContain('0 个正在思考')
        expect(api.getTask).not.toHaveBeenCalled()
    })
    it('discards late transcripts after closing and stops the active capture', async () => {
        const { view, api } = setup()
        let resolve!: (value: { text: string }) => void
        api.transcribeAudio.mockReturnValue(new Promise(done => { resolve = done }))
        click('开始说话')
        await waitFor(() => expect(api.transcribeAudio).toHaveBeenCalledOnce())
        const signal = vi.mocked(capture).mock.calls[0][0]
        view.unmount()
        expect(signal.aborted).toBe(true)
        await act(async () => resolve({ text: '现在怎么样' }))
        expect(api.getSessions).not.toHaveBeenCalled()
        expect(speak).not.toHaveBeenCalled()
    })
    it('interrupts synthesis before the next mic opens; no stale completion restarts it', async () => {
        let complete!: () => void
        vi.mocked(speak).mockImplementationOnce(() => new Promise(done => { complete = done }))
        setup()
        click('开始说话')
        await waitFor(() => expect(speak).toHaveBeenCalledOnce())
        const signal = vi.mocked(speak).mock.calls[0][1]
        vi.mocked(capture).mockImplementationOnce(async () => {
            expect(signal.aborted).toBe(true)
            return new Blob(['again'])
        })
        click('打断并追问')
        await waitFor(() => expect(speak).toHaveBeenCalledTimes(2))
        await act(async () => complete())
        expect(capture).toHaveBeenCalledTimes(2)
    })
    it('only loops after opt-in and a spoken stop never calls the work port again', async () => {
        const { api } = setup()
        api.transcribeAudio.mockResolvedValueOnce({ text: '现在怎么样' }).mockResolvedValueOnce({ text: '停' })
        fireEvent.click(screen.getByRole('switch', { name: '连续对话' }))
        click('开始说话')
        await waitFor(() => expect(capture).toHaveBeenCalledTimes(2))
        expect(speak).toHaveBeenCalledOnce()
        expect(api.getSessions).toHaveBeenCalledOnce()
    })
    it('typed questions and muted speech never start audio playback', async () => {
        const { api } = setup()
        click('现在怎么样？')
        await waitFor(() => expect(api.getSessions).toHaveBeenCalledOnce())
        expect(capture).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole('switch', { name: '朗读回答' }))
        click('开始说话')
        await waitFor(() => expect(api.getSessions).toHaveBeenCalledTimes(2))
        expect(speak).not.toHaveBeenCalled()
    })
    it('offlining clears the old answer', async () => {
        setup()
        click('现在怎么样？')
        await screen.findByText(/0 个在线会话/)
        fireEvent(window, new Event('offline'))
        expect(screen.queryByText(/0 个在线会话/)).toBeNull()
    })
})

describe('H01 open conversation', () => {
    async function submit(text: string) {
        const field = screen.getByRole('textbox')
        fireEvent.change(field, { target: { value: text } })
        click('提问')
        await screen.findByText(text)
    }

    it('does not mistake the runtime question for a previous pending request, even with speech turned off', async () => {
        const { api } = setup(true)
        fireEvent.click(screen.getByRole('switch', { name: '朗读回答' }))
        click('要我做什么？')
        await screen.findByText(/没有发现等你处理/)
        const q = '嗯，你能够读？你在运行在哪个环境上呢？'
        await submit(q)
        await screen.findByText('自然对话回答')
        expect(api.askCompanion).toHaveBeenCalledWith(q, [], expect.any(AbortSignal), 'muted')
        expect(api.getSessions).toHaveBeenCalledTimes(1)
        expect(speak).not.toHaveBeenCalled()
        await submit('那手机呢？')
        expect(api.askCompanion).toHaveBeenLastCalledWith('那手机呢？',
            [{ question: q, reply: '自然对话回答' }], expect.any(AbortSignal), 'muted')
        await submit('哪些会话在工作？')
        expect(api.getSessions).toHaveBeenCalledTimes(2)
    })
    it('keeps the last four pairs, never sends work details and clears history on disconnect', async () => {
        const { api } = setup(true)
        for (let i = 0; i < 6; i++) {
            await submit('用一句话说说数字' + i)
            await waitFor(() => expect(api.askCompanion).toHaveBeenCalledTimes(i + 1))
        }
        expect(api.askCompanion).toHaveBeenLastCalledWith('用一句话说说数字5',
            [1, 2, 3, 4].map(i => ({ question: '用一句话说说数字' + i, reply: '自然对话回答' })), expect.any(AbortSignal), 'text')
        fireEvent(window, new Event('offline'))
        await submit('刚才说了什么？')
        expect(api.askCompanion).toHaveBeenLastCalledWith('刚才说了什么？', [], expect.any(AbortSignal), 'text')
    })
    it('cancels a pending model response on close and never reads the late result aloud', async () => {
        const { api, view } = setup()
        let finish!: (answer: { text: string }) => void
        api.askCompanion.mockReturnValue(new Promise(resolve => { finish = resolve }))
        api.transcribeAudio.mockResolvedValueOnce({ text: '说一个冷笑话' })
        click('开始说话')
        await waitFor(() => expect(api.askCompanion).toHaveBeenCalledOnce())
        const call = vi.mocked(api.askCompanion).mock.calls[0]
        view.unmount()
        expect(call[2].aborted).toBe(true)
        await act(async () => finish({ text: 'late' }))
        expect(speak).not.toHaveBeenCalled()
    })
    it('speaks a real model turn, resumes capture if requested and reports a disconnected model honestly', async () => {
        const { api } = setup()
        api.transcribeAudio.mockResolvedValueOnce({ text: '你好小哈' }).mockResolvedValueOnce({ text: '你是谁' })
        api.askCompanion.mockResolvedValueOnce({ text: '我叫小哈。' }).mockRejectedValueOnce(new Error())
        fireEvent.click(screen.getByRole('switch', { name: '连续对话' }))
        click('开始说话')
        await screen.findByText(/本机对话模型暂时没有响应/)
        expect(capture).toHaveBeenCalledTimes(2)
        expect(speak).toHaveBeenCalledOnce()
        expect(api.getSessions).not.toHaveBeenCalled()
    })
})

describe('voice plus tools', () => {
    const plan: CompanionReply = {
        text: '需要确认。',
        receipt: { area: 'tasks', title: '任务', operation: 'create', outcome: 'confirm', via: 'model',
            callId: 'call-1', at: Date.now(), cursor: 'one', confirmation: 'one', rows: [{ label: '任务', detail: '核对报告' }] }
    }

    it('allows a spoken interruption only after opt-in and real playout; sends the already buffered utterance once', async () => {
        const { api } = setup(true)
        expect(screen.queryByRole('switch', { name: '语音插话' })).toBeNull()
        fireEvent.click(screen.getByRole('switch', { name: '连续对话' }))
        expect(screen.getByRole('switch', { name: '语音插话' })).toHaveAttribute('aria-checked', 'false')
        fireEvent.click(screen.getByRole('switch', { name: '语音插话' }))
        const clip = new Blob(['question two'])
        let start!: () => void
        let detect!: () => void
        vi.mocked(speak).mockImplementationOnce(async (_text, signal, play) => {
            start = play
            await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve()))
        })
        vi.mocked(capture).mockResolvedValueOnce(new Blob(['one'])).mockImplementationOnce(async (_, ready, _meter, monitor) => {
            monitor!.armed()
            return new Promise(resolve => {
                detect = () => { ready(() => {}); resolve(clip) }
            })
        })
        api.transcribeAudio.mockResolvedValueOnce({ text: '现在怎么样' }).mockResolvedValueOnce({ text: '帮我创建任务，核对报告' })
        api.askCompanion.mockResolvedValueOnce(plan)
        click('开始说话')
        await waitFor(() => expect(speak).toHaveBeenCalledOnce())
        expect(capture).toHaveBeenCalledOnce()
        act(start)
        expect(await screen.findByText(/麦克风已开启/)).toBeVisible()
        act(detect)
        await screen.findByText('需要确认。')
        expect(vi.mocked(speak).mock.calls[0][1].aborted).toBe(true)
        expect(api.transcribeAudio.mock.calls.at(1)?.at(0)).toBe(clip)
        expect(capture).toHaveBeenCalledTimes(2)
        expect(api.resolveCompanion).not.toHaveBeenCalled()
        expect(screen.getByText('核对报告')).toBeVisible()
        expect(screen.queryByRole('button', { name: '开始说话' })).toBeNull()
    })

    it('only sends the opaque reference after a button press, not speech or the draft text', async () => {
        const { api } = setup()
        api.askCompanion.mockResolvedValueOnce(plan)
        api.resolveCompanion.mockResolvedValueOnce({ text: '已回读。', receipt: { ...plan.receipt!, confirmation: undefined, outcome: 'verified' } })
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '帮我创建任务，核对报告' } })
        click('提问')
        await screen.findByText('需要确认。')
        expect(api.resolveCompanion).not.toHaveBeenCalled()
        click('确认提交')
        await screen.findByText('已回读。')
        expect(api.resolveCompanion).toHaveBeenCalledWith({ confirmation: 'one', decision: 'apply' }, expect.any(AbortSignal))
        expect(api.resolveCompanion).toHaveBeenCalledOnce()
        expect(screen.queryByRole('button', { name: '确认提交' })).toBeNull()
    })

    it('withdraws a proposal on a new question and never treats OK as permission', async () => {
        const { api } = setup()
        api.askCompanion.mockResolvedValueOnce(plan)
        const field = screen.getByRole('textbox')
        fireEvent.change(field, { target: { value: '帮我创建任务，核对报告' } })
        click('提问')
        await screen.findByText('需要确认。')
        fireEvent.change(field, { target: { value: '好' } })
        click('提问')
        await screen.findByText(/没有执行操作/)
        expect(api.resolveCompanion).toHaveBeenCalledWith({ confirmation: 'one', decision: 'cancel' }, expect.any(AbortSignal))
        expect(api.resolveCompanion).toHaveBeenCalledOnce()
    })

    it('reads checked results from a voice proposal and explains the same receipt without a second submission', async () => {
        const { api } = setup()
        api.transcribeAudio.mockResolvedValueOnce({ text: '创建任务：核对报告' })
        api.askCompanion.mockResolvedValueOnce(plan)
        api.resolveCompanion.mockResolvedValueOnce({ text: '已核对结果。', receipt: {
            ...plan.receipt!, confirmation: undefined, cursor: undefined, outcome: 'verified'
        } })
        click('开始说话')
        await screen.findByText('需要确认。')
        click('确认提交')
        await screen.findByText('已核对结果。')
        expect(vi.mocked(speak).mock.calls.map(args => args[0])).toEqual(['需要确认。', '已核对结果。'])
        click('依据呢？')
        await screen.findByText(/重新读取了同一条记录/)
        expect(api.askCompanion).toHaveBeenCalledOnce()
        expect(api.resolveCompanion).toHaveBeenCalledOnce()
    })

    it('preserves uncertainty on a lost decision response', async () => {
        const { api } = setup()
        api.askCompanion.mockResolvedValueOnce(plan)
        api.resolveCompanion.mockRejectedValueOnce(new Error('no response'))
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '帮我创建任务，核对报告' } })
        click('提问')
        await screen.findByText('需要确认。')
        click('确认提交')
        await screen.findByText(/未能核实提交结果/)
        expect(api.resolveCompanion).toHaveBeenCalledOnce()
        expect(screen.queryByRole('button', { name: '确认提交' })).toBeNull()
    })
})
