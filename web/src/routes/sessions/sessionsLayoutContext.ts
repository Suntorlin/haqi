import { createContext, useContext } from 'react'
import type { SessionListDensity } from '@/hooks/useSessionListDensity'

/** What the sessions layout (list + detail) tells the chat beside it: the sidebar toggle and the list density. */
export type SessionsLayoutContextValue = {
    toggleSidebarFromHeader: () => void
    showDesktopSidebar: boolean
    density: SessionListDensity
}

export const SessionsLayoutContext = createContext<SessionsLayoutContextValue | null>(null)

export function useSessionsLayoutContext() {
    return useContext(SessionsLayoutContext)
}
