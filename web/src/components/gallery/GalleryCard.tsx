import { StarIcon } from '@/components/mobile/icons'
import { FitText } from '@/components/ui/FitText'
import { IconButton } from '@/components/ui/IconButton'
import { useTranslation } from '@/lib/use-translation'
import { cn } from '@/lib/utils'
import type { GalleryItem } from '@/types/api'
import { GalleryCover } from './GalleryCover'
import { daysLeft, fadeStyle, hashSeed, phaseOf, vitalityOf, type GalleryPhase } from './galleryModel'

type Translate = (key: string, params?: Record<string, string | number>) => string

/** Three print shapes, picked per report, so the wall has a rhythm instead of a grid of equal tiles. */
const ASPECTS = ['aspect-[4/5]', 'aspect-[5/6]', 'aspect-[3/4]'] as const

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

/** A catalogue number: No. 07. */
export function catalogueNumber(n: number): string {
    return `No. ${String(n).padStart(2, '0')}`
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

/** The star on a print: always there once starred; otherwise it shows when the pointer is over the print. */
function PrintStar(props: { starred: boolean; onToggle: () => void }) {
    return (
        <StarButton
            starred={props.starred}
            onToggle={props.onToggle}
            className={cn(
                'absolute right-2 top-2 transition-opacity duration-150',
                !props.starred && 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:hidden'
            )}
        />
    )
}

/**
 * One work on the wall: a print, then a museum label (catalogue number, title, date). The period shows only when
 * it is nearly over; a print near its end loses colour, an expired one is grey.
 */
export function GalleryCard(props: {
    item: GalleryItem
    number: number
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
    const late = phase === 'ending' || phase === 'expired'
    return (
        <article className="gallery-work group mb-8 break-inside-avoid lg:mb-12" style={fadeStyle(vitalityOf(item, now))}>
            <div className="relative">
                <button
                    type="button"
                    onClick={props.onOpen}
                    aria-current={props.selected ? 'true' : undefined}
                    aria-label={item.title}
                    className={cn(
                        'gallery-print block w-full text-left outline-none ring-offset-4 ring-offset-[var(--gallery-wall)] focus-visible:ring-2 focus-visible:ring-[var(--social-fg-subtle)]',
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
                <PrintStar starred={item.starredAt !== null} onToggle={props.onToggleStar} />
            </div>
            <button type="button" onClick={props.onOpen} className="mt-4 block w-full text-left" tabIndex={-1}>
                <div className="text-caption tabular-nums tracking-wide text-[var(--social-fg-subtle)]">{catalogueNumber(props.number)}</div>
                <FitText kind="title" lines={2} text={item.title} className="gallery-serif mt-1 text-body leading-snug text-[var(--social-fg)]" />
                <div className="mt-1.5 text-caption text-[var(--social-fg-subtle)]">
                    {formatGalleryDate(item.createdAt, locale, now)}
                    {late ? (
                        <span className={phase === 'ending' ? 'text-[var(--social-warning)]' : undefined}>{` · ${phaseText(item, phase, now, t)}`}</span>
                    ) : null}
                </div>
            </button>
        </article>
    )
}

/** The featured work: a wide print beside its key number, a large title and the report's conclusion. */
export function FeaturedWork(props: {
    item: GalleryItem
    number: number
    now: number
    hubUrl: (path: string) => string
    onOpen: () => void
    onToggleStar: () => void
}) {
    const { locale } = useTranslation()
    const { item, now } = props
    return (
        <article className="gallery-work group mb-14 grid items-center gap-6 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] md:gap-12 lg:mb-20">
            <div className="relative">
                <button type="button" onClick={props.onOpen} aria-label={item.title} className="gallery-print block w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--social-fg-subtle)]">
                    <GalleryCover wide seed={item.reportId} imageUrl={item.coverPath ? props.hubUrl(item.coverPath) : null} className="aspect-[16/9] w-full" />
                </button>
                <PrintStar starred={item.starredAt !== null} onToggle={props.onToggleStar} />
            </div>
            <button type="button" onClick={props.onOpen} className="block text-left" tabIndex={-1}>
                <div className="text-caption tabular-nums tracking-wide text-[var(--social-fg-subtle)]">{catalogueNumber(props.number)}</div>
                {item.keyStat ? (
                    <div className="mt-4 flex items-baseline gap-2">
                        <span className="gallery-serif text-display leading-none text-[var(--social-fg)]">{item.keyStat.value}</span>
                        <span className="text-footnote text-[var(--social-fg-muted)]">{item.keyStat.label}</span>
                    </div>
                ) : null}
                <h2 className="gallery-serif mt-4 text-title leading-snug text-[var(--social-fg)]">{item.title}</h2>
                {item.lead ? <FitText kind="preview" lines={3} text={item.lead} className="mt-3 text-footnote leading-relaxed text-[var(--social-fg-muted)]" /> : null}
                <div className="mt-4 text-caption text-[var(--social-fg-subtle)]">{formatGalleryDate(item.createdAt, locale, now)}</div>
            </button>
        </article>
    )
}
