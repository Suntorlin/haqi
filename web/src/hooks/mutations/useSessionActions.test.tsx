import type { ReactNode } from 'react'
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '@/api/client'
import type { Session, SessionResponse } from '@/types/api'
import { queryKeys } from '@/lib/query-keys'
import { useSessionActions } from './useSessionActions'

function cached(): SessionResponse {
    return {
        session: {
            id: 'session-1',
            active: true,
            permissionMode: 'default',
            metadata: { path: '/repo', host: 'mac', model: 'sonnet' }
        } as unknown as Session
    }
}

function setup(setModel: () => Promise<void>) {
    const api = {
        setModel: vi.fn(setModel),
        getSession: vi.fn(() => new Promise<SessionResponse>(() => undefined))
    }
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    queryClient.setQueryData(queryKeys.session('session-1'), cached())
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useSessionActions(api as unknown as ApiClient, 'session-1', 'claude'), { wrapper })
    const model = () => queryClient.getQueryData<SessionResponse>(queryKeys.session('session-1'))?.session.metadata?.model
    return { result, model }
}

describe('useSessionActions settings', () => {
    it('shows the new model before the hub answers', async () => {
        let finish: () => void = () => undefined
        const { result, model } = setup(() => new Promise<void>((resolve) => { finish = resolve }))
        let pending: Promise<void> = Promise.resolve()
        act(() => { pending = result.current.setModel('opus') })
        await vi.waitFor(() => expect(model()).toBe('opus'))
        finish()
        await act(async () => { await pending })
    })

    it('puts the old model back when the hub refuses', async () => {
        const { result, model } = setup(() => Promise.reject(new Error('HTTP 400')))
        await act(async () => {
            await expect(result.current.setModel('opus')).rejects.toThrow('HTTP 400')
        })
        expect(model()).toBe('sonnet')
    })
})
