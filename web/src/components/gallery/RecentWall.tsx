import { useEffect, useMemo, useRef, useState } from 'react'
import type { ApiClient } from '@/api/client'
import { CheckIcon, PlusIcon } from '@/components/mobile/icons'
import { Spinner } from '@/components/Spinner'
import { Button } from '@/components/ui/button'
import { Chip } from '@/components/ui/Chip'
import { EmptyState } from '@/components/ui/EmptyState'
import { FitText } from '@/components/ui/FitText'
import { IconButton } from '@/components/ui/IconButton'
import { useGalleryActions, useGalleryCandidateDays, useGalleryCandidates } from '@/hooks/queries/useGallery'
import { useTranslation } from '@/lib/use-translation'
import { cn } from '@/lib/utils'
import type { GalleryCandidate } from '@/types/api'
import { GalleryCover } from './GalleryCover'
import { DAY_MS } from './galleryModel'

/** How many days the time strip shows, ending today. */
const STRIP_DAYS = 60

type Range = { kind: 'today' | 'week' | 'month' | 'all' } | { kind: 'day'; day: string }
const PRESETS = ['today', 'week', 'month', 'all'] as const

function startOfDay(at: number): number {
    const date = new Date(at)
    date.setHours(0, 0, 0, 0)
    return date.getTime()
}

/** A local day as the hub counts it: YYYY-MM-DD. */
export function dayKey(at: number): string {
    const date = new Date(at)
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function dayStart(key: string): number {
    const [y, m, d] = key.split('-').map(Number)
    return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1).getTime()
}

/** since / until (ms) for a range; null = open. */
export function rangeBounds(range: Range, now: number): { since: number | null; until: number | null } {
    const today = startOfDay(now)
    switch (range.kind) {
        case 'today': return { since: today, until: null }
        case 'week': return { since: today - 6 * DAY_MS, until: null }
        case 'month': return { since: today - 29 * DAY_MS, until: null }
        case 'all': return { since: null, until: null }
        case 'day': {
            const start = dayStart(range.day)
            return { since: start, until: start + DAY_MS }
        }
    }
}

function shortDay(key: string): string {
    const [, m, d] = key.split('-')
    return `${m}.${d}`
}

/**
 * The time strip: one bar per day for the last STRIP_DAYS days, as tall as the number of reports written that day.
 * Bars inside the chosen range are dark; tapping a bar picks that day, tapping it again lets go.
 */
function TimeStrip(props: { counts: Map<string, number>; now: number; range: Range; onPick: (day: string | null) => void }) {
    const { t } = useTranslation()
    const today = startOfDay(props.now)
    const days = useMemo(() => Array.from({ length: STRIP_DAYS }, (_, i) => dayKey(today - (STRIP_DAYS - 1 - i) * DAY_MS)), [today])
    const max = Math.max(1, ...days.map((day) => props.counts.get(day) ?? 0))
    const bounds = rangeBounds(props.range, props.now)
    const inRange = (day: string) => {
        const start = dayStart(day)
        return (bounds.since === null || start >= bounds.since) && (bounds.until === null || start < bounds.until)
    }
    return (
        <div>
            <div className="flex h-14 items-end gap-[2px]" role="listbox" aria-label={t('gallery.recent.strip')}>
                {days.map((day) => {
                    const count = props.counts.get(day) ?? 0
                    const picked = props.range.kind === 'day' && props.range.day === day
                    return (
                        <button
                            key={day}
                            type="button"
                            role="option"
                            aria-selected={picked}
                            title={t('gallery.recent.dayCount', { day: shortDay(day), n: count })}
                            onClick={() => props.onPick(picked ? null : day)}
                            className="group/bar flex h-full min-w-0 flex-1 items-end"
                        >
                            <span
                                className={cn(
                                    'block w-full transition-colors duration-150',
                                    picked ? 'bg-[var(--social-fg)]' : inRange(day) ? 'bg-[var(--social-fg-muted)] group-hover/bar:bg-[var(--social-fg)]' : 'bg-[var(--social-border)] group-hover/bar:bg-[var(--social-fg-subtle)]'
                                )}
                                style={{ height: count > 0 ? `${Math.max(8, Math.round((count / max) * 100))}%` : '2px' }}
                            />
                        </button>
                    )
                })}
            </div>
            <div className="gallery-mono mt-2 flex justify-between text-caption text-[var(--social-fg-subtle)]">
                <span>{shortDay(days[0] ?? '')}</span>
                <span>{t('gallery.recent.today')}</span>
            </div>
        </div>
    )
}

function Tile(props: { candidate: GalleryCandidate; hung: boolean; onHang: () => void }) {
    const { t } = useTranslation()
    const { candidate } = props
    const time = new Date(candidate.createdAt)
    return (
        <article className={cn('gallery-work group', props.hung && 'opacity-60')}>
            <div className="relative">
                <div className="gallery-stage flex aspect-square w-full items-center justify-center p-[10%]">
                    <GalleryCover seed={candidate.reportId} keyStat={candidate.keyStat} className="gallery-print aspect-[4/5] h-full" />
                </div>
                {/* A pointer gets a button over the print on hover; a phone a small + in the corner. */}
                <div className={cn(
                    'absolute inset-x-0 bottom-3 justify-center transition-opacity duration-150 [@media(hover:hover)]:flex hidden',
                    props.hung ? 'opacity-100' : 'opacity-0 focus-within:opacity-100 group-hover:opacity-100'
                )}>
                    <Button size="sm" variant={props.hung ? 'ghost' : 'default'} disabled={props.hung} onClick={props.onHang}>
                        {props.hung
                            ? <><CheckIcon className="mr-1 h-4 w-4" />{t('gallery.hung')}</>
                            : <><PlusIcon className="mr-1 h-4 w-4" />{t('gallery.hang')}</>}
                    </Button>
                </div>
                <IconButton
                    size="xs"
                    variant={props.hung ? 'ghost' : 'filled'}
                    label={props.hung ? t('gallery.hung') : t('gallery.hang')}
                    disabled={props.hung}
                    onClick={props.onHang}
                    className="absolute right-2 top-2 [@media(hover:hover)]:hidden"
                >
                    {props.hung ? <CheckIcon className="h-4 w-4" /> : <PlusIcon className="h-4 w-4" />}
                </IconButton>
            </div>
            <div className="mt-2.5">
                <div className="gallery-mono text-caption text-[var(--social-fg-subtle)]">
                    {`${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`}
                </div>
                <FitText kind="title" lines={2} text={candidate.title} className="gallery-serif mt-1 text-footnote leading-snug text-[var(--social-fg)]" />
            </div>
        </article>
    )
}

/**
 * Reports not on the wall yet, as a gallery: a strip that shows how they spread over the last two months, a range
 * to look at (today, 7 days, 30 days, all, or one day picked on the strip), then the reports in day sections, newest
 * first, loading more as the reader scrolls. Each one hangs with one button.
 */
export function RecentWall(props: { api: ApiClient | null; query: string; now: number; initialRange?: 'today' | 'week' | 'month' | 'all' }) {
    const { t, locale } = useTranslation()
    const [range, setRange] = useState<Range>({ kind: props.initialRange ?? 'week' })
    const [hung, setHung] = useState<ReadonlySet<string>>(new Set())
    const bounds = useMemo(() => rangeBounds(range, props.now), [range, props.now])
    const stripSince = startOfDay(props.now) - (STRIP_DAYS - 1) * DAY_MS
    const days = useGalleryCandidateDays(props.api, props.query, { since: stripSince, until: null }, true)
    const counts = useMemo(() => new Map(days.map((entry) => [entry.day, entry.count])), [days])
    const { candidates, isLoading, hasMore, loadingMore, loadMore } = useGalleryCandidates(props.api, props.query, bounds, true)
    const { put } = useGalleryActions(props.api)
    const sentinel = useRef<HTMLDivElement>(null)

    useEffect(() => {
        const node = sentinel.current
        if (!node || !hasMore) return
        const observer = new IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting)) loadMore()
        }, { rootMargin: '600px' })
        observer.observe(node)
        return () => observer.disconnect()
    }, [hasMore, loadMore, candidates.length])

    const sections = useMemo(() => {
        const map = new Map<string, GalleryCandidate[]>()
        for (const candidate of candidates) {
            const key = dayKey(candidate.createdAt)
            map.set(key, [...(map.get(key) ?? []), candidate])
        }
        return [...map.entries()]
    }, [candidates])

    const weekday = (key: string) => new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(new Date(dayStart(key)))
    const hang = (reportId: string) => {
        setHung((current) => new Set(current).add(reportId))
        put.mutate({ reportId, input: {} }, {
            onError: () => setHung((current) => { const next = new Set(current); next.delete(reportId); return next })
        })
    }

    return (
        <section>
            <div className="mb-10 grid gap-5 lg:grid-cols-[auto_minmax(0,1fr)] lg:items-end lg:gap-10">
                <div role="radiogroup" aria-label={t('gallery.recent.range')} className="flex flex-nowrap gap-2 overflow-x-auto">
                    {PRESETS.map((kind) => (
                        <Chip key={kind} selected={range.kind === kind} role="radio" aria-checked={range.kind === kind} onClick={() => setRange({ kind })} className="shrink-0">
                            {t(`gallery.recent.${kind}`)}
                        </Chip>
                    ))}
                    {range.kind === 'day' ? <Chip selected className="shrink-0">{shortDay(range.day)}</Chip> : null}
                </div>
                <TimeStrip counts={counts} now={props.now} range={range} onPick={(day) => setRange(day ? { kind: 'day', day } : { kind: 'week' })} />
            </div>

            {isLoading && candidates.length === 0 ? (
                <div className="flex justify-center py-16"><Spinner size="md" label={null} /></div>
            ) : candidates.length === 0 ? (
                <EmptyState title={t('gallery.candidates.none')} />
            ) : (
                sections.map(([key, list]) => (
                    <div key={key} className="mb-12">
                        <h3 className="gallery-mono mb-5 flex items-baseline gap-3 border-b border-[var(--social-divider)] pb-2 text-caption uppercase text-[var(--social-fg-subtle)]">
                            <span className="text-[var(--social-fg)]">{shortDay(key)}</span>
                            <span>{weekday(key)}</span>
                            <span className="ml-auto">{t('gallery.recent.count', { n: counts.get(key) ?? list.length })}</span>
                        </h3>
                        <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                            {list.map((candidate) => (
                                <Tile
                                    key={candidate.reportId}
                                    candidate={candidate}
                                    hung={candidate.inGallery || hung.has(candidate.reportId)}
                                    onHang={() => hang(candidate.reportId)}
                                />
                            ))}
                        </div>
                    </div>
                ))
            )}
            <div ref={sentinel} className="flex h-10 items-center justify-center">
                {loadingMore ? <Spinner size="sm" label={null} /> : null}
            </div>
        </section>
    )
}
