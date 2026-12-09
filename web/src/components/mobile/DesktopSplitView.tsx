import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useSessionSidebarWidth } from '@/hooks/useSessionSidebarWidth'
import { useTranslation } from '@/lib/use-translation'

/**
 * Desktop list | content split: resizable list column next to the main pane (WeChat for desktop).
 * Every desktop page with a list uses it (chats, tasks, staff, scheduled, loops, memory), so their list
 * columns share one width (400 at 1280 and up, until the user drags it) and their edges line up.
 */
type DesktopSplit = { listVisible: boolean; onToggleList?: () => void }

const DesktopSplitContext = createContext<DesktopSplit | null>(null)

/**
 * The list column state of the split around this pane. `DesktopPaneHeader` reads it, so every detail
 * pane gets the hide / show list button without each page passing it down.
 */
export function useDesktopSplit(): DesktopSplit | null {
    return useContext(DesktopSplitContext)
}

export function DesktopSplitView(props: {
    list: ReactNode
    listVisible: boolean
    /** Hide / show the list column; the pane header shows the toggle button when this is set. */
    onToggleList?: () => void
    children: ReactNode
}) {
    const { t } = useTranslation()
    const { sidebarWidth, isResizing, startSidebarResize, resetSidebarWidth } = useSessionSidebarWidth()
    const split = useMemo(() => ({ listVisible: props.listVisible, onToggleList: props.onToggleList }), [props.listVisible, props.onToggleList])

    return (
        <DesktopSplitContext.Provider value={split}>
            <div className="flex h-full min-h-0">
                <aside
                    className={`${props.listVisible ? 'flex' : 'hidden'} relative h-full shrink-0 flex-col border-r border-[var(--social-border)] bg-[var(--social-canvas)]`}
                    style={{ width: sidebarWidth }}
                >
                    {props.list}
                    <div
                        className="group absolute inset-y-0 -right-[5px] z-20 w-[9px] cursor-col-resize"
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={t('sessions.sidebar.resize')}
                        title={t('sessions.sidebar.resize')}
                        onPointerDown={startSidebarResize}
                        onDoubleClick={resetSidebarWidth}
                    >
                        <div
                            className={`absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 transition-colors ${isResizing ? 'bg-[var(--social-fg-subtle)]' : 'bg-transparent group-hover:bg-[var(--social-border)]'}`}
                        />
                    </div>
                </aside>
                <main className="flex min-w-0 flex-1 flex-col bg-[var(--social-canvas)]">
                    <div className="min-h-0 flex-1">
                        {props.children}
                    </div>
                </main>
            </div>
        </DesktopSplitContext.Provider>
    )
}
