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

function setup() {
    const api = {
        getTasks: vi.fn(async () => ({ tasks: [] })),
        getSessions: vi.fn(async () => ({ sessions: [] })),
        getTask: vi.fn(async () => { throw Error() }),
        getSession: vi.fn(async () => { throw Error() }),
        getDictationStatus: vi.fn(async () => ({ available: true })),
        transcribeAudio: vi.fn(async () => ({ text: '现在有多少个会话在工作？' }))
    }
    const view = render(<I18nProvider><Dialog open><VoiceRoom api={api} scope={{ kind: 'overview' }} close={vi.fn()} /></Dialog></I18nProvider>)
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
