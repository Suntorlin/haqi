/**
 * The four pages under 我 (memory, gallery, loops, settings). On desktop the rail lists them
 * under 我 and /me opens the one used last; on the phone /me stays a list of them.
 */
export type MeSubpage = 'memory' | 'gallery' | 'loops' | 'settings'

export const ME_SUBPAGES: ReadonlyArray<MeSubpage> = ['memory', 'gallery', 'loops', 'settings']

export const ME_SUBPAGE_ROUTES: Record<MeSubpage, '/memory' | '/gallery' | '/review-loops' | '/settings'> = {
    memory: '/memory',
    gallery: '/gallery',
    loops: '/review-loops',
    settings: '/settings'
}

const STORAGE_KEY = 'haqi:me:last-subpage'

/** The page under 我 that `pathname` shows, or null. */
export function meSubpageOf(pathname: string): MeSubpage | null {
    for (const key of ME_SUBPAGES) {
        const route = ME_SUBPAGE_ROUTES[key]
        if (pathname === route || pathname.startsWith(`${route}/`)) return key
    }
    return null
}

/** The page under 我 opened last; memory the first time. */
export function readLastMeSubpage(): MeSubpage {
    try {
        const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY)
        return ME_SUBPAGES.find((key) => key === raw) ?? 'memory'
    } catch {
        return 'memory'
    }
}

export function writeLastMeSubpage(key: MeSubpage): void {
    try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, key)
    } catch {
        // Private mode or a full store: /me falls back to memory.
    }
}
