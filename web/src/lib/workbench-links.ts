/**
 * The sites outside HAQI that 我 links to (phone: a group on the 我 page; desktop: the rail under 我).
 *
 * The addresses are deployment settings, so they are not in the repository: the build reads them from
 * `web/.env.local`, one variable for each site (`WORKBENCH_LINK_ENV`). A site with no address is left out;
 * with none, 我 shows no group.
 * To add a site: a line in `WORKBENCH_LINK_ENV`, its variable in `.env.local`, its three texts in the
 * locales (`mePage.workbench.<key>.*`) and its icon in `WorkbenchLinkIcon`.
 */
export type WorkbenchLinkKey = 'market' | 'qihao' | 'director'

export type WorkbenchLink = { key: WorkbenchLinkKey; url: string }

/** Order of the rows, and the build variable that holds each address. */
export const WORKBENCH_LINK_ENV: ReadonlyArray<{ key: WorkbenchLinkKey; env: string }> = [
    { key: 'market', env: 'VITE_WORKBENCH_MARKET_URL' },
    { key: 'qihao', env: 'VITE_WORKBENCH_QIHAO_URL' },
    { key: 'director', env: 'VITE_WORKBENCH_DIRECTOR_URL' }
]

/** Keeps the sites that have a public https address: the user opens them away from this machine. */
export function readWorkbenchLinks(env: Record<string, unknown>): WorkbenchLink[] {
    const links: WorkbenchLink[] = []
    for (const item of WORKBENCH_LINK_ENV) {
        const raw = env[item.env]
        if (typeof raw !== 'string' || !raw.trim()) continue
        try {
            const url = new URL(raw.trim())
            if (url.protocol !== 'https:' || /^(localhost$|127\.|10\.|192\.168\.)/.test(url.hostname)) continue
            links.push({ key: item.key, url: url.toString() })
        } catch {
            // Not an address: leave the site out.
        }
    }
    return links
}

export const WORKBENCH_LINKS: ReadonlyArray<WorkbenchLink> = readWorkbenchLinks(import.meta.env)

/** Opens the site in a new tab; this page keeps no handle on it. */
export function openWorkbenchLink(link: WorkbenchLink): void {
    window.open(link.url, '_blank', 'noopener,noreferrer')
}
