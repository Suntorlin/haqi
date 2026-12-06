import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { ApiClient } from '@/api/client'
import type { SessionsResponse } from '@/types/api'
import { queryKeys } from '@/lib/query-keys'
import { isSessionPinned } from '@/lib/session-pins'
import { useSessionPin } from '@/hooks/mutations/useSessionPin'

/**
 * Archive (stop) a session. A pinned session is unpinned too, so it does not stay in the pinned
 * row as an offline avatar. Every archive entry point goes through here. The row goes offline at once
 * (optimistic), and comes back if the hub refuses.
 */
export function useArchiveSession(api: ApiClient | null): (sessionId: string) => Promise<void> {
    const queryClient = useQueryClient()
    const pinSession = useSessionPin(api)

    return useCallback(async (sessionId) => {
        if (!api) {
            throw new Error('Session unavailable')
        }
        const previous = queryClient.getQueryData<SessionsResponse>(queryKeys.sessions)
        if (previous) {
            queryClient.setQueryData<SessionsResponse>(queryKeys.sessions, {
                ...previous,
                sessions: previous.sessions.map((item) => (
                    item.id === sessionId ? { ...item, active: false, thinking: false } : item
                ))
            })
        }
        try {
            await api.archiveSession(sessionId)
        } catch (error) {
            if (previous) queryClient.setQueryData(queryKeys.sessions, previous)
            throw error
        }
        try {
            // Fresh tags, so unpinning keeps tags added elsewhere in the meantime.
            const { session } = await api.getSession(sessionId)
            if (isSessionPinned(session)) {
                await pinSession(session, false)
            }
        } catch (error) {
            // The archive went through; a failed unpin only leaves the avatar in the pinned row.
            console.error('Failed to unpin archived session', error)
        } finally {
            void queryClient.invalidateQueries({ queryKey: queryKeys.session(sessionId) })
            void queryClient.invalidateQueries({ queryKey: queryKeys.sessions })
        }
    }, [api, pinSession, queryClient])
}
