import { useMemo, useState } from 'react'
import { useMatchRoute, useNavigate } from '@tanstack/react-router'
import { FeaturedWork, GalleryCard } from '@/components/gallery/GalleryCard'
import { GalleryAddDialog } from '@/components/gallery/GalleryAddDialog'
import { GalleryCover } from '@/components/gallery/GalleryCover'
import { GalleryReaderPage, GalleryReaderPanel } from '@/components/gallery/GalleryReader'
import {
    countPhases,
    matchesFilter,
    periodDays,
    sortForWall,
    type GalleryFilter,
    type GalleryPeriod
} from '@/components/gallery/galleryModel'
import { LoadingState } from '@/components/LoadingState'
import { MobileSearchField } from '@/components/mobile/MobileSearchField'
import { PlusCircleIcon, PlusIcon } from '@/components/mobile/icons'
import { MobilePageHeader, MobileTabBar } from '@/components/mobile/MobileTabBar'
import { Button } from '@/components/ui/button'
import { Chip } from '@/components/ui/Chip'
import { EmptyState } from '@/components/ui/EmptyState'
import { IconButton } from '@/components/ui/IconButton'
import { useGallery, useGalleryActions } from '@/hooks/queries/useGallery'
import { useIsMobileLayout } from '@/hooks/useIsMobileLayout'
import { useMinuteClock } from '@/hooks/useMinuteClock'
import { useAppContext } from '@/lib/app-context'
import { useTranslation } from '@/lib/use-translation'
import type { GalleryItem } from '@/types/api'

const FILTERS: readonly GalleryFilter[] = ['onShow', 'starred', 'ending', 'expired']

/** Three small covers fanned out: the empty wall's picture. */
function EmptyWallArt() {
    return (
        <div className="relative h-24 w-40" aria-hidden="true">
            <GalleryCover seed="haqi-gallery-a" className="absolute left-4 top-2 h-20 w-16 -rotate-6 rounded-md" />
            <GalleryCover seed="haqi-gallery-c" className="absolute right-4 top-2 h-20 w-16 rotate-6 rounded-md" />
            <GalleryCover seed="haqi-gallery-b" className="absolute left-12 top-0 h-24 w-16 rounded-md" />
        </div>
    )
}

/** The wall's opening: what the gallery is, how many works hang, and how many are near their end. */
function WallHeading(props: { counts: ReturnType<typeof countPhases>; onAdd: () => void; showAdd: boolean }) {
    const { t } = useTranslation()
    return (
        <header className="mb-6 flex items-end justify-between gap-4 lg:mb-8">
            <div className="min-w-0">
                <div className="text-caption uppercase tracking-wide text-[var(--social-fg-subtle)]">{t('gallery.eyebrow')}</div>
                <h1 className="gallery-serif mt-2 text-display leading-tight text-[var(--social-fg)]">
                    {t('gallery.headline', { n: props.counts.onShow })}
                </h1>
                <p className="mt-2 text-footnote text-[var(--social-fg-muted)]">
                    {t('gallery.summary', { starred: props.counts.starred, ending: props.counts.ending, expired: props.counts.expired })}
                </p>
            </div>
            {props.showAdd ? (
                <Button onClick={props.onAdd} className="shrink-0">
                    <PlusIcon className="mr-1.5 h-4 w-4" />
                    {t('gallery.add')}
                </Button>
            ) : null}
        </header>
    )
}

/**
 * The report gallery: reports worth keeping, hung as works on a wall. Each has a period it stays on show; starred
 * works never expire. While on show, a report's share links keep opening past their own expiry.
 * Phone: the wall, or one report full screen. Desktop: the wall, with the report sliding in from the right.
 */
export default function GalleryPage() {
    const { api } = useAppContext()
    const { t } = useTranslation()
    const navigate = useNavigate()
    const matchRoute = useMatchRoute()
    const isMobile = useIsMobileLayout()
    const now = useMinuteClock()
    const { items, isLoading, error } = useGallery(api)
    const { put, remove } = useGalleryActions(api)
    const [filter, setFilter] = useState<GalleryFilter>('onShow')
    const [query, setQuery] = useState('')
    const [adding, setAdding] = useState(false)

    const match = matchRoute({ to: '/gallery/$reportId' })
    const selectedId = match ? match.reportId : null
    const selected = selectedId ? items.find((item) => item.reportId === selectedId) ?? null : null

    const counts = useMemo(() => countPhases(items, now), [items, now])
    const visible = useMemo(() => {
        const needle = query.trim().toLowerCase()
        return sortForWall(items).filter((item) => matchesFilter(item, filter, now)
            && (!needle || item.title.toLowerCase().includes(needle) || (item.lead ?? '').toLowerCase().includes(needle)))
    }, [items, filter, query, now])
    // The first work leads the wall when the whole show is in view: the latest starred work, or the newest.
    const featured = filter === 'onShow' && !query.trim() && visible.length >= 3 ? visible[0] ?? null : null
    const wall = featured ? visible.slice(1) : visible

    const hubUrl = (path: string) => api?.hubUrl(path) ?? path
    const open = (item: GalleryItem) => navigate({ to: '/gallery/$reportId', params: { reportId: item.reportId } })
    const close = () => navigate({ to: '/gallery' })
    const toggleStar = (item: GalleryItem) => put.mutate({ reportId: item.reportId, input: { starred: item.starredAt === null } })
    const actionsFor = (item: GalleryItem) => ({
        onToggleStar: () => toggleStar(item),
        onSetPeriod: (period: GalleryPeriod) => put.mutate({ reportId: item.reportId, input: { expiresInDays: periodDays(period) } }),
        onRemove: async () => {
            await remove.mutateAsync(item.reportId)
            close()
        },
        removing: remove.isPending
    })

    if (isMobile && selected) {
        return <GalleryReaderPage item={selected} now={now} hubUrl={hubUrl} onBack={close} {...actionsFor(selected)} />
    }

    const empty = !isLoading && !error && items.length === 0

    return (
        <div className="relative flex h-full min-h-0 flex-col bg-[var(--social-surface)]">
            {isMobile ? (
                <MobilePageHeader
                    title={t('gallery.title')}
                    actions={(
                        <IconButton className="text-[var(--social-fg)]" label={t('gallery.add')} onClick={() => setAdding(true)}>
                            <PlusCircleIcon className="h-[24px] w-[24px]" />
                        </IconButton>
                    )}
                />
            ) : null}
            <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="mx-auto w-full max-w-[1320px] px-4 pb-12 pt-4 lg:px-10 lg:pt-12">
                    {isLoading ? (
                        <LoadingState className="flex w-full justify-center py-24" />
                    ) : error ? (
                        <EmptyState variant="page" title={t('gallery.loadFailed')} subtitle={error} />
                    ) : empty ? (
                        <EmptyState
                            variant="page"
                            illustration={<EmptyWallArt />}
                            title={t('gallery.empty.title')}
                            subtitle={t('gallery.empty.subtitle')}
                            action={{ label: t('gallery.add'), onClick: () => setAdding(true) }}
                        />
                    ) : (
                        <>
                            <WallHeading counts={counts} onAdd={() => setAdding(true)} showAdd={!isMobile} />
                            <div className="mb-8 flex flex-col gap-3 lg:mb-10 lg:flex-row lg:items-center lg:justify-between">
                                <div role="tablist" className="flex flex-nowrap gap-2 overflow-x-auto">
                                    {FILTERS.map((key) => (
                                        <Chip key={key} selected={filter === key} onClick={() => setFilter(key)} role="tab" aria-selected={filter === key}>
                                            {`${t(`gallery.filter.${key}`)} ${counts[key]}`}
                                        </Chip>
                                    ))}
                                </div>
                                <div className="lg:w-72">
                                    <MobileSearchField value={query} onChange={setQuery} placeholder={t('gallery.search')} />
                                </div>
                            </div>
                            {featured ? (
                                <FeaturedWork
                                    item={featured}
                                    now={now}
                                    hubUrl={hubUrl}
                                    onOpen={() => open(featured)}
                                    onToggleStar={() => toggleStar(featured)}
                                />
                            ) : null}
                            {wall.length === 0 && !featured ? (
                                <EmptyState title={t('gallery.emptyFilter')} />
                            ) : (
                                <div className="columns-2 gap-3 md:columns-3 md:gap-6 xl:columns-4 xl:gap-8">
                                    {wall.map((item) => (
                                        <GalleryCard
                                            key={item.reportId}
                                            item={item}
                                            now={now}
                                            hubUrl={hubUrl}
                                            selected={item.reportId === selectedId}
                                            onOpen={() => open(item)}
                                            onToggleStar={() => toggleStar(item)}
                                        />
                                    ))}
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>
            {isMobile ? <MobileTabBar active="gallery" /> : null}
            {!isMobile && selected ? (
                <GalleryReaderPanel item={selected} now={now} hubUrl={hubUrl} onClose={close} {...actionsFor(selected)} />
            ) : null}
            <GalleryAddDialog api={api} open={adding} onOpenChange={setAdding} />
        </div>
    )
}
