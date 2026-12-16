import type { ReactNode } from 'react'
import { MobilePageHeader, MobileTabBar, type MobileTab } from '@/components/mobile/MobileTabBar'
import { SubPageHeader } from '@/components/mobile/SubPageHeader'
import { cn } from '@/lib/utils'

/**
 * The shell of every phone top-level page (chats, tasks, staff, scheduled, memory, gallery, loops, settings):
 * the large-title header, one body, the tab bar. Pages only give the header content and the body.
 *
 * - `scroll` (default): the body scrolls. Pass `scroll={false}` when the page brings its own scroller
 *   (a virtual list, or a list body shared with the desktop column); the body is then a flex column.
 * - `onBack`: a second-level page inside a tab (memory, gallery, loops, settings under 我). The header is a
 *   SubPageHeader with a back button and the same actions; the tab bar stays, with the owning tab lit.
 * - Tab bar drag fixes for iOS Safari (modlist B5) live here and in MobileTabBar only, so every top-level
 *   page gets them at once: the body contains its overscroll, the header and tab bar take no pan gestures.
 */
export function TabScreen(props: {
    tab: MobileTab
    title: ReactNode
    subtitle?: ReactNode
    /** Title only, centred on the actions: no subtitle line at all. */
    bare?: boolean
    actions?: ReactNode
    /** Align the header with a `max-w-content` body instead of the list width. */
    contentWidth?: boolean
    sessionsBadge?: number
    scroll?: boolean
    className?: string
    bodyClassName?: string
    /** Lines between the header and the body that do not scroll (an error line). */
    banner?: ReactNode
    /** Second-level page inside a tab: back button in a SubPageHeader in place of the large title. */
    onBack?: () => void
    /** Dialogs and sheets of the page; rendered after the tab bar. */
    overlays?: ReactNode
    children: ReactNode
}) {
    const scroll = props.scroll ?? true
    return (
        <div data-tab-screen={props.tab} className={cn('flex h-full min-h-0 flex-col bg-[var(--social-canvas)]', props.className)}>
            {props.onBack ? (
                <SubPageHeader
                    title={props.title}
                    subtitle={props.subtitle}
                    actions={props.actions}
                    onBack={props.onBack}
                />
            ) : (
                <MobilePageHeader
                    title={props.title}
                    subtitle={props.subtitle}
                    bare={props.bare}
                    actions={props.actions}
                    contentWidth={props.contentWidth}
                />
            )}
            {props.banner}
            <div
                data-tab-screen-body=""
                // B5: a list scrolled to its end keeps the gesture instead of handing it to the page (iOS Safari).
                className={cn('min-h-0 flex-1 overscroll-y-contain', scroll ? 'overflow-y-auto' : 'flex flex-col', props.bodyClassName)}
            >
                {props.children}
            </div>
            <MobileTabBar active={props.tab} sessionsBadge={props.sessionsBadge} />
            {props.overlays}
        </div>
    )
}
