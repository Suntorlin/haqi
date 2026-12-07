import { StarIcon } from '@/components/mobile/icons'
import { FitText } from '@/components/ui/FitText'
import { IconButton } from '@/components/ui/IconButton'
import { useTranslation } from '@/lib/use-translation'
import { cn } from '@/lib/utils'
import type { GalleryItem } from '@/types/api'
import { GalleryCover } from './GalleryCover'
import { daysLeft, fadeStyle, hashSeed, lifeLeft, phaseOf, vitalityOf, type GalleryPhase } from './galleryModel'

type Translate = (key: string, params?: Record<string, string | number>) => string

/** Three cover shapes, picked per report, so the wall has a rhythm instead of a grid of equal tiles. */
const ASPECTS = ['aspect-[4/5]', 'aspect-square', 'aspect-[3/4]'] as const

export function formatGalleryDate(at: number, locale: string, now: number): string {
    const date = new Date(at)
    const sameYear = date.getFullYear() === new Date(now).getFullYear()
    return new Intl.DateTimeFormat(locale, sameYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' }).format(date)
}

export function phaseText(item: GalleryItem, phase: GalleryPhase, now: number, t: Translate): string {
    switch (phase) {
        case 'starred': return t('gallery.phase.starred')
        case 'forever': return t('gallery.phase.forever')
        case 'expired': return t('gallery.phase.expired')
        default: return t('gallery.phase.daysLeft', { n: daysLeft(item.expiresAt ?? now, now) })
    }
}

/** What is left of a timed work's period, as a hairline under its label. Works with no period get none. */
function LifeLine(props: { left: number | null; ending: boolean }) {
    if (props.left === null) return null
    return (
        <div className="mt-2 h-[2px] w-full overflow-hidden rounded-full bg-[var(--social-divider)]" aria-hidden="true">
            <div
                className={cn('h-full rounded-full', props.ending ? 'bg-[var(--social-warning)]' : 'bg-[var(--social-fg-subtle)]')}
                style={{ width: `${Math.max(2, Math.round(props.left * 100))}%` }}
            />
        </div>
    )
}

export function StarButton(props: { starred: boolean; onToggle: () => void; className?: string; variant?: 'muted' | 'ghost' }) {
    const { t } = useTranslation()
    return (
        <IconButton
            size="xs"
            variant={props.variant ?? 'muted'}
            label={props.starred ? t('gallery.unstar') : t('gallery.star')}
            aria-pressed={props.starred}
            onClick={props.onToggle}
            className={cn(props.starred ? 'text-[var(--social-fg)]' : 'text-[var(--social-fg-muted)]', props.className)}
        >
            <StarIcon filled={props.starred} className="h-4 w-4" />
        </IconButton>
    )
}

/**
 * One work on the wall: the cover, then a museum label (title, the report's conclusion, date and how long it stays).
 * A work near the end of its period loses colour; an expired one is grey.
 */
export function GalleryCard(props: {
    item: GalleryItem
    now: number
    hubUrl: (path: string) => string
    selected?: boolean
    onOpen: () => void
    onToggleStar: () => void
}) {
    const { t, locale } = useTranslation()
    const { item, now } = props
    const phase = phaseOf(item, now)
    const aspect = ASPECTS[hashSeed(`${item.reportId}:aspect`) % ASPECTS.length]
    const starred = item.starredAt !== null
    return (
        <article className="gallery-work mb-6 break-inside-avoid lg:mb-8" style={fadeStyle(vitalityOf(item, now))}>
            <div className="relative">
                <button
                    type="button"
                    onClick={props.onOpen}
                    aria-current={props.selected ? 'true' : undefined}
                    className={cn(
                        'block w-full overflow-hidden rounded-2xl text-left outline-none ring-offset-2 ring-offset-[var(--social-surface)] focus-visible:ring-2 focus-visible:ring-[var(--social-fg-subtle)]',
                        props.selected && 'ring-2 ring-[var(--social-fg)]'
                    )}
                >
                    <GalleryCover
                        seed={item.reportId}
                        keyStat={item.keyStat}
                        imageUrl={item.coverPath ? props.hubUrl(item.coverPath) : null}
                        className={cn(aspect, 'w-full')}
                    />
                </button>
                <StarButton starred={starred} onToggle={props.onToggleStar} className="absolute right-2 top-2" />
            </div>
            <button type="button" onClick={props.onOpen} className="mt-3 block w-full px-0.5 text-left" tabIndex={-1}>
                <FitText kind="title" lines={3} text={item.title} className="text-body font-semibold leading-snug text-[var(--social-fg)]" />
                {item.lead ? (
                    <FitText kind="preview" lines={2} text={item.lead} className="mt-1 text-footnote text-[var(--social-fg-muted)]" />
                ) : null}
                <div className="mt-2 flex items-center gap-1.5 text-caption text-[var(--social-fg-subtle)]">
                    <span>{formatGalleryDate(item.createdAt, locale, now)}</span>
                    <span aria-hidden="true">·</span>
                    <span className={phase === 'ending' ? 'text-[var(--social-warning)]' : undefined}>{phaseText(item, phase, now, t)}</span>
                </div>
                <LifeLine left={lifeLeft(item, now)} ending={phase === 'ending'} />
            </button>
        </article>
    )
}

/** The featured work at the top of the wall: a wide cover beside a large title and the report's conclusion. */
export function FeaturedWork(props: {
    item: GalleryItem
    now: number
    hubUrl: (path: string) => string
    onOpen: () => void
    onToggleStar: () => void
}) {
    const { t, locale } = useTranslation()
    const { item, now } = props
    const phase = phaseOf(item, now)
    return (
        <article className="gallery-work mb-10 grid items-end gap-5 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] md:gap-8 lg:mb-14">
            <div className="relative">
                <button type="button" onClick={props.onOpen} className="block w-full overflow-hidden rounded-2xl text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--social-fg-subtle)]">
                    <GalleryCover wide seed={item.reportId} imageUrl={item.coverPath ? props.hubUrl(item.coverPath) : null} className="aspect-[16/9] w-full" />
                </button>
                <StarButton starred={item.starredAt !== null} onToggle={props.onToggleStar} className="absolute right-3 top-3" />
            </div>
            <button type="button" onClick={props.onOpen} className="block text-left" tabIndex={-1}>
                <div className="text-caption uppercase tracking-wide text-[var(--social-fg-subtle)]">{t('gallery.featured')}</div>
                {item.keyStat ? (
                    <div className="mt-3 flex items-baseline gap-2">
                        <span className="gallery-serif text-display leading-none text-[var(--social-fg)]">{item.keyStat.value}</span>
                        <span className="text-footnote text-[var(--social-fg-muted)]">{item.keyStat.label}</span>
                    </div>
                ) : null}
                <h2 className="gallery-serif mt-3 text-title leading-snug text-[var(--social-fg)] xl:text-display">{item.title}</h2>
                {item.lead ? <FitText kind="preview" lines={3} text={item.lead} className="mt-3 text-body leading-relaxed text-[var(--social-fg-muted)]" /> : null}
                <div className="mt-4 flex items-center gap-1.5 text-caption text-[var(--social-fg-subtle)]">
                    <span>{formatGalleryDate(item.createdAt, locale, now)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{phaseText(item, phase, now, t)}</span>
                </div>
            </button>
        </article>
    )
}
