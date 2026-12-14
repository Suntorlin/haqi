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
