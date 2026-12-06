import { useCallback, useEffect, useRef, type PointerEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { ApiClient } from '@/api/client'
import { prefetchMessageWindow } from '@/lib/message-window-store'
import { queryKeys } from '@/lib/query-keys'

/** Hover this long before loading (a pointer passing over the list does not load every row). */
const HOVER_INTENT_MS = 120

/**
 * Load a session (detail + latest messages) when the user shows intent to open it: a mouse resting on
 * its row, or a finger pressing it (about 100ms before the click lands). Opening it then shows the
 * thread from cache instead of a loading state. Spread the handlers on the row.
 */
export function useSessionPrefetch(api: ApiClient | null, sessionId: string) {
    const queryClient = useQueryClient()
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

    const prefetch = useCallback(() => {
        if (!api) return
        void queryClient.prefetchQuery({
            queryKey: queryKeys.session(sessionId),
            queryFn: () => api.getSession(sessionId),
        })
        void prefetchMessageWindow(api, sessionId).catch(() => undefined)
    }, [api, queryClient, sessionId])

    const cancel = useCallback(() => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = null
    }, [])

    useEffect(() => cancel, [cancel])

    return {
        onPointerEnter: (event: PointerEvent) => {
            if (event.pointerType !== 'mouse') return
            cancel()
            timer.current = setTimeout(prefetch, HOVER_INTENT_MS)
        },
        onPointerLeave: cancel,
        onPointerDown: () => {
            cancel()
            prefetch()
        },
    }
}
