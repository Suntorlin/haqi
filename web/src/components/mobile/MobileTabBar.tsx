import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate } from '@tanstack/react-router'
import { useSessions } from '@/hooks/queries/useSessions'
import { usePlatform } from '@/hooks/usePlatform'
import { CountBadge } from '@/components/ui/badge'
import { IconButton } from '@/components/ui/IconButton'
import { ChatsIcon, EmployeesIcon, GalleryIcon, GroupsIcon, MeIcon, MemoryIcon, RefreshIcon, ScheduledIcon, SlidersIcon, WorkbenchLinkIcon } from '@/components/mobile/icons'
import { ME_SUBPAGES, ME_SUBPAGE_ROUTES, meSubpageOf, readLastMeSubpage, writeLastMeSubpage, type MeSubpage } from '@/lib/me-subpage'
import { WORKBENCH_LINKS, openWorkbenchLink } from '@/lib/workbench-links'
import { useAppContext } from '@/lib/app-context'
import { preloadTab } from '@/lib/route-preload'
import { useTranslation } from '@/lib/use-translation'
import { cn } from '@/lib/utils'
import { FitLine, FitText } from '@/components/ui/FitText'

/** The page a TabScreen belongs to. Pages reached from 我 (memory, gallery, settings) light the 我 tab. */
export type MobileTab = 'sessions' | 'groups' | 'employees' | 'scheduled' | 'me' | 'memory' | 'gallery' | 'settings'

/** The five tabs of the phone tab bar and the desktop rail (modlist B4), in order. */
export type NavTabKey = 'sessions' | 'groups' | 'employees' | 'scheduled' | 'me'

const TAB_ROUTES: Record<NavTabKey, '/sessions' | '/groups' | '/employees' | '/scheduled' | '/me'> = {
    sessions: '/sessions',
    // 任务: the task page now; the workbench replaces this tab's content later.
    groups: '/groups',
    employees: '/employees',
    scheduled: '/scheduled',
    me: '/me'
}

function navTabOf(tab: MobileTab): NavTabKey {
    return tab === 'memory' || tab === 'gallery' || tab === 'settings' ? 'me' : tab
}

type NavTab = { key: NavTabKey; label: string; icon: (filled: boolean) => ReactNode; badge?: number }

/** One config for the phone tab bar and the desktop rail: same five entries, same order, same labels. */
function useNavTabs(sessionsBadge?: number): NavTab[] {
    const { t } = useTranslation()
    return [
        { key: 'sessions', label: t('mobile.tab.sessions'), icon: (filled) => <ChatsIcon filled={filled} />, badge: sessionsBadge },
        { key: 'groups', label: t('mobile.tab.groups'), icon: (filled) => <GroupsIcon filled={filled} /> },
        { key: 'employees', label: t('mobile.tab.employees'), icon: (filled) => <EmployeesIcon filled={filled} /> },
        { key: 'scheduled', label: t('mobile.tab.scheduledShort'), icon: (filled) => <ScheduledIcon filled={filled} /> },
        { key: 'me', label: t('mobile.tab.me'), icon: (filled) => <MeIcon filled={filled} /> }
    ]
}

function NavBadge(props: { count?: number }) {
    return <CountBadge count={props.count ?? 0} className="absolute -right-2.5 -top-1.5" />
}

/** Bottom tab bar of the phone top-level pages: five tabs, each an icon over its name. */
export function MobileTabBar(props: { active: MobileTab; sessionsBadge?: number }) {
    const navigate = useNavigate()
    const { api } = useAppContext()
    const queryClient = useQueryClient()
    const { haptic } = usePlatform()
    const tabs = useNavTabs(props.sessionsBadge)
    const active = navTabOf(props.active)

    return (
        // touch-none (B5): a drag that starts on the bar does not pan the page in iOS Safari; taps still work.
        <nav data-orb-avoid className="social-bar relative z-20 shrink-0 touch-none border-t border-[var(--social-border)] pb-[var(--safe-bottom)]">
            <div className="mx-auto flex h-[54px] max-w-xl">
                {tabs.map((tab) => {
                    const isActive = tab.key === active
                    return (
                        <IconButton
                            key={tab.key}
                            label={tab.label}
                            onPointerDown={() => {
                                if (!isActive) preloadTab(tab.key, api, queryClient)
                            }}
                            onClick={() => {
                                // On a page reached from 我 (loops, settings, memory) the 我 tab is lit
                                // but still goes back to 我; only the tab's own page ignores the tap.
                                if (tab.key === props.active) return
                                haptic.selection()
                                navigate({ to: TAB_ROUTES[tab.key] })
                            }}
                            aria-current={isActive ? 'page' : undefined}
                            className={cn(
                                'relative h-[54px] w-auto flex-1 flex-col gap-0.5 rounded-xl hover:bg-transparent',
                                isActive ? 'text-[var(--social-fg)]' : 'text-[var(--social-fg-subtle)] hover:text-[var(--social-fg-subtle)]'
                            )}
                        >
                            <span className="relative">
                                {tab.icon(isActive)}
                                <NavBadge count={tab.badge} />
                            </span>
                            <TabLabel text={tab.label} />
                        </IconButton>
                    )
                })}
            </div>
        </nav>
    )
}

/** The tab name under its icon: one line, the size of a count badge. */
function TabLabel(props: { text: string }) {
    return <FitText kind="label" lines={1} text={props.text} className="max-w-full px-0.5 text-micro" />
}

function getActiveTab(pathname: string): NavTabKey {
    if (pathname.startsWith('/groups')) return 'groups'
    if (pathname.startsWith('/employees')) return 'employees'
    if (pathname.startsWith('/scheduled')) return 'scheduled'
    // Memory, gallery, loops and settings are rows of 我.
    if (['/me', '/memory', '/gallery', '/review-loops', '/settings'].some((prefix) => pathname.startsWith(prefix))) return 'me'
    return 'sessions'
}

/** Desktop counterpart of the tab bar: a slim rail on the left edge with the same five tabs, icon over name. */
export function DesktopNavRail() {
    const navigate = useNavigate()
    const pathname = useLocation({ select: (location) => location.pathname })
    const { api } = useAppContext()
    const queryClient = useQueryClient()
    const { sessions } = useSessions(api)
    const pendingSessions = useMemo(
        () => sessions.filter((session) => session.active && session.pendingRequestsCount > 0).length,
        [sessions]
    )
    const tabs = useNavTabs(pendingSessions)
    const active = getActiveTab(pathname)
    const activeSubpage = meSubpageOf(pathname)
    const { t } = useTranslation()
    // Remember the page under 我 so that 我 and /me open it again (desktop has no 我 page).
    useEffect(() => {
        if (activeSubpage) writeLastMeSubpage(activeSubpage)
    }, [activeSubpage])
    const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const cancelHover = () => {
        if (hoverTimerRef.current) {
            clearTimeout(hoverTimerRef.current)
            hoverTimerRef.current = null
        }
    }
    useEffect(() => cancelHover, [])

    const renderTab = (tab: NavTab) => {
        const isActive = tab.key === active
        const warmNow = () => {
            cancelHover()
            if (!isActive) preloadTab(tab.key, api, queryClient)
        }
        const warmOnHover = () => {
            cancelHover()
            if (isActive) return
            hoverTimerRef.current = setTimeout(() => {
                hoverTimerRef.current = null
                preloadTab(tab.key, api, queryClient)
            }, 80)
        }
        return (
            <IconButton
                key={tab.key}
                label={tab.label}
                onMouseEnter={warmOnHover}
                onMouseLeave={cancelHover}
                onFocus={warmNow}
                onPointerDown={warmNow}
                onClick={() => navigate({ to: tab.key === 'me' ? ME_SUBPAGE_ROUTES[readLastMeSubpage()] : TAB_ROUTES[tab.key] })}
                aria-current={isActive ? 'page' : undefined}
                aria-expanded={tab.key === 'me' ? isActive : undefined}
                aria-controls={tab.key === 'me' && isActive ? ME_GROUP_ID : undefined}
                className={cn(
                    'relative h-14 w-14 flex-col gap-0.5 rounded-tile',
                    // W12: one grey block per column: under 我, only the open sub-page gets it; 我 keeps the filled
                    // icon and the primary ink.
                    isActive && tab.key === 'me' && activeSubpage !== null
                        ? 'text-[var(--social-fg)] hover:bg-[var(--social-hover)]'
                        : isActive
                        ? 'bg-[var(--social-muted)] text-[var(--social-fg)]'
                        : 'text-[var(--social-fg-muted)] hover:bg-[var(--social-hover)] hover:text-[var(--social-fg)]'
                )}
            >
                <span className="relative">
                    {tab.icon(isActive)}
                    <NavBadge count={tab.badge} />
                </span>
                <TabLabel text={tab.label} />
            </IconButton>
        )
    }

    // 4.5rem, not 72px: the tabs are sized in rem, so a larger root font widens the rail with them and keeps
    // room on both sides (rail).
    return (
        <nav className="flex h-full w-[4.5rem] shrink-0 flex-col items-center border-r border-[var(--social-border)] bg-[var(--social-canvas)] pb-4 pt-[calc(1rem+env(safe-area-inset-top))]">
            <IconButton
                variant="filled"
                label="HAQI"
                onClick={() => navigate({ to: '/sessions' })}
                className="mb-5 rounded-xl text-body font-semibold tracking-[-0.04em]"
            >
                H
            </IconButton>
            {/* The tabs scroll when the window is too short (or the text too large); H stays put. */}
            <div className="rail-scroll flex min-h-0 w-full flex-1 flex-col items-center gap-2 overflow-y-auto overscroll-contain py-1">
                {tabs.map((tab) => (
                    tab.key === 'me' && active === 'me' ? (
                        <div key={tab.key} className="flex flex-col items-center gap-1">
                            {renderTab(tab)}
                            <MeSubpageGroup active={activeSubpage} label={t('mobile.tab.me')} onOpen={(key) => navigate({ to: ME_SUBPAGE_ROUTES[key] })} />
                        </div>
                    ) : renderTab(tab)
                ))}
            </div>
        </nav>
    )
}

const ME_GROUP_ID = 'desktop-rail-me-pages'
const SUB_ICON_CLASS = 'h-5 w-5'

/**
 * Desktop rail: the four pages under 我 and the workbench sites, shown below 我 while one of the pages is open.
 * Icon over name like the tabs, one size smaller and set in by a line on the left.
 */
function MeSubpageGroup(props: { active: MeSubpage | null; label: string; onOpen: (key: MeSubpage) => void }) {
    const { t } = useTranslation()
    const items: Record<MeSubpage, { label: string; icon: (filled: boolean) => ReactNode }> = {
        memory: { label: t('mobile.tab.memory'), icon: (filled) => <MemoryIcon filled={filled} className={SUB_ICON_CLASS} /> },
        gallery: { label: t('mobile.tab.gallery'), icon: (filled) => <GalleryIcon filled={filled} className={SUB_ICON_CLASS} /> },
        loops: { label: t('mobile.tab.loops'), icon: () => <RefreshIcon className={SUB_ICON_CLASS} /> },
        settings: { label: t('settings.title'), icon: () => <SlidersIcon className={SUB_ICON_CLASS} /> }
    }
    return (
        <div
            id={ME_GROUP_ID}
            role="group"
            aria-label={props.label}
            className="ml-2 flex flex-col items-center gap-0.5 border-l border-[var(--social-border)] pl-1"
        >
            {ME_SUBPAGES.map((key) => {
                const isActive = key === props.active
                return (
                    <IconButton
                        key={key}
                        label={items[key].label}
                        onClick={() => {
                            if (!isActive) props.onOpen(key)
                        }}
                        aria-current={isActive ? 'page' : undefined}
                        className={cn(
                            'relative h-11 w-12 flex-col gap-0.5 rounded-tile',
                            isActive
                                ? 'bg-[var(--social-muted)] text-[var(--social-fg)]'
                                : 'text-[var(--social-fg-muted)] hover:bg-[var(--social-hover)] hover:text-[var(--social-fg)]'
                        )}
                    >
                        {items[key].icon(isActive)}
                        <TabLabel text={items[key].label} />
                    </IconButton>
                )
            })}
            {/* Sites outside HAQI, after a line: each opens in a new tab. The tooltip has the full name and what it is. */}
            {WORKBENCH_LINKS.length > 0 ? <div role="separator" className="my-0.5 h-px w-8 bg-[var(--social-border)]" /> : null}
            {WORKBENCH_LINKS.map((link) => (
                <IconButton
                    key={link.key}
                    label={`${t(`mePage.workbench.${link.key}.title`)}：${t(`mePage.workbench.${link.key}.desc`)}`}
                    onClick={() => openWorkbenchLink(link)}
                    className="relative h-11 w-12 flex-col gap-0.5 rounded-tile text-[var(--social-fg-muted)] hover:bg-[var(--social-hover)] hover:text-[var(--social-fg)]"
                >
                    <WorkbenchLinkIcon link={link.key} className={SUB_ICON_CLASS} />
                    <TabLabel text={t(`mePage.workbench.${link.key}.short`)} />
                </IconButton>
            ))}
        </div>
    )
}

/** Title and summary line of a top-level page. */
export const PAGE_TITLE_CLASS = 'text-title font-normal tracking-[-0.015em] text-[var(--social-fg)]'
export const PAGE_SUBTITLE_CLASS = 'mt-1 text-caption text-[var(--social-fg-muted)]'

/**
 * Large-title page header of the top-level pages (phone pages, desktop list columns).
 * Desktop: 72px tall, title 20px from the top, so it lines up with `DesktopPaneHeader` beside it.
 */
export function MobilePageHeader(props: {
    title: ReactNode
    subtitle?: ReactNode
    actions?: ReactNode
    /** Align with a `max-w-content` page body (settings) instead of the list column. */
    contentWidth?: boolean
    /** Fill the width, left-aligned: a header whose width changes keeps its title in place (split head). */
    fill?: boolean
    /** Title only: no subtitle line (not even the empty one); the title is centred on the actions. */
    bare?: boolean
}) {
    return (
        // touch-none (B5): a drag that starts on the header does not pan the page in iOS Safari.
        <header className="social-bar relative z-20 shrink-0 touch-none pt-[env(safe-area-inset-top)]">
            {/* min-h: a subtitle that does not fit wraps (it often carries counts) instead of being cut (W5). */}
            <div className={cn('mx-auto flex min-h-14 items-center gap-2 pr-3 lg:min-h-[72px]', props.fill ? 'pl-5' : props.contentWidth ? 'max-w-content pl-5' : 'max-w-xl pl-5')}>
                <div className="min-w-0 flex-1">
                    <FitLine text={props.title} className={PAGE_TITLE_CLASS} />
                    {/* No subtitle: an empty line keeps the title where it sits on the other top-level pages. */}
                    {props.bare ? null : props.subtitle ? (
                        <p className={cn(PAGE_SUBTITLE_CLASS, 'break-words')}>{props.subtitle}</p>
                    ) : (
                        <p aria-hidden="true" className={PAGE_SUBTITLE_CLASS}>{'\u00a0'}</p>
                    )}
                </div>
                {props.actions ? (
                    <div className="flex shrink-0 items-center gap-1">
                        {props.actions}
                    </div>
                ) : null}
            </div>
        </header>
    )
}

