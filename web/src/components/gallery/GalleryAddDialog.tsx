import { useEffect, useState } from 'react'
import type { ApiClient } from '@/api/client'
import { MobileSearchField } from '@/components/mobile/MobileSearchField'
import { CheckIcon } from '@/components/mobile/icons'
import { Spinner } from '@/components/Spinner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/EmptyState'
import { FitText } from '@/components/ui/FitText'
import { ChoiceChips } from '@/components/ui/FormControls'
import { useGalleryActions, useGalleryCandidates } from '@/hooks/queries/useGallery'
import { useTranslation } from '@/lib/use-translation'
import { GalleryCover } from './GalleryCover'
import { formatGalleryDate } from './GalleryCard'
import { DEFAULT_PERIOD, GALLERY_PERIODS, periodDays, type GalleryPeriod } from './galleryModel'

/** The search waits for a pause in typing before it asks the hub. */
function useDebounced(value: string, ms: number): string {
    const [debounced, setDebounced] = useState(value)
    useEffect(() => {
        const timer = window.setTimeout(() => setDebounced(value), ms)
        return () => window.clearTimeout(timer)
    }, [value, ms])
    return debounced
}

/**
 * Picks reports for the wall: recent reports not yet on show, newest first. The search matches titles; a pasted
 * share link finds its report. The period chosen above applies to every report added from here.
 */
export function GalleryAddDialog(props: { api: ApiClient | null; open: boolean; onOpenChange: (open: boolean) => void }) {
    const { t, locale } = useTranslation()
    const [query, setQuery] = useState('')
    const [period, setPeriod] = useState<GalleryPeriod>(DEFAULT_PERIOD)
    const [added, setAdded] = useState<ReadonlySet<string>>(new Set())
    const debounced = useDebounced(query, 250)
    const { candidates, isLoading } = useGalleryCandidates(props.api, debounced, props.open)
    const { put } = useGalleryActions(props.api)
    const now = Date.now()

    useEffect(() => {
        if (!props.open) {
            setQuery('')
            setAdded(new Set())
        }
    }, [props.open])

    const add = (reportId: string) => {
        setAdded((current) => new Set(current).add(reportId))
        put.mutate(
            { reportId, input: { expiresInDays: periodDays(period) } },
            { onError: () => setAdded((current) => { const next = new Set(current); next.delete(reportId); return next }) }
        )
    }

    return (
        <Dialog open={props.open} onOpenChange={props.onOpenChange}>
            <DialogContent className="flex max-h-[85vh] max-w-xl flex-col gap-3">
                <DialogTitle className="text-headline">{t('gallery.picker.title')}</DialogTitle>
                <div className="flex items-center gap-3">
                    <span className="shrink-0 text-footnote text-[var(--social-fg-muted)]">{t('gallery.picker.period')}</span>
                    <ChoiceChips
                        label={t('gallery.picker.period')}
                        value={period}
                        onChange={setPeriod}
                        className="flex-nowrap overflow-x-auto"
                        options={GALLERY_PERIODS.map((value) => ({ value, label: t(`gallery.period.${value}`) }))}
                    />
                </div>
                <MobileSearchField value={query} onChange={setQuery} placeholder={t('gallery.picker.search')} />
                <div className="-mx-1 min-h-[240px] flex-1 overflow-y-auto px-1">
                    {isLoading && candidates.length === 0 ? (
                        <div className="flex justify-center py-12"><Spinner size="md" label={null} /></div>
                    ) : candidates.length === 0 ? (
                        <EmptyState title={t('gallery.picker.empty')} />
                    ) : (
                        <ul className="flex flex-col">
                            {candidates.map((candidate) => {
                                const done = candidate.inGallery || added.has(candidate.reportId)
                                return (
                                    <li key={candidate.reportId} className="flex items-center gap-3 rounded-xl py-2">
                                        <GalleryCover seed={candidate.reportId} className="h-14 w-11 shrink-0 rounded-md" />
                                        <div className="min-w-0 flex-1">
                                            <FitText kind="title" lines={2} text={candidate.title} className="text-body text-[var(--social-fg)]" />
                                            <div className="mt-0.5 text-caption text-[var(--social-fg-subtle)]">
                                                {formatGalleryDate(candidate.createdAt, locale, now)}
                                                {candidate.keyStat ? ` · ${candidate.keyStat.value} ${candidate.keyStat.label}` : ''}
                                            </div>
                                        </div>
                                        <Button
                                            size="sm"
                                            variant={done ? 'ghost' : 'secondary'}
                                            disabled={done}
                                            onClick={() => add(candidate.reportId)}
                                            className="shrink-0"
                                        >
                                            {done ? <><CheckIcon className="mr-1 h-4 w-4" />{t('gallery.picker.added')}</> : t('gallery.picker.add')}
                                        </Button>
                                    </li>
                                )
                            })}
                        </ul>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    )
}
