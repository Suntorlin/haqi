import { useState } from 'react'
import { ReportFrame } from '@/components/AssistantChat/ReportFrame'
import { CheckIcon, CloseIcon, ClipboardIcon, ExternalLinkIcon, TrashIcon } from '@/components/mobile/icons'
import { SubPageHeader } from '@/components/mobile/SubPageHeader'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Chip } from '@/components/ui/Chip'
import { FitText } from '@/components/ui/FitText'
import { IconButton } from '@/components/ui/IconButton'
import { SettingChip } from '@/components/ui/SettingChip'
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard'
import { useTranslation } from '@/lib/use-translation'
import type { GalleryItem } from '@/types/api'
import { formatGalleryDate, phaseText, StarButton } from './GalleryCard'
import { GALLERY_PERIODS, periodDays, phaseOf, type GalleryPeriod } from './galleryModel'

type Actions = {
    onToggleStar: () => void
    onSetPeriod: (period: GalleryPeriod) => void
    onRemove: () => Promise<void>
    removing: boolean
}

/** The share token in a gallery item's path: `/share/r/<token>`. */
function tokenOf(item: GalleryItem): string {
    return decodeURIComponent(item.sharePath.split('/').pop() ?? '')
}

/** Period, copy link and remove: one row under the reader's header. */
function ReaderToolbar(props: { item: GalleryItem; now: number } & Actions) {
    const { t } = useTranslation()
    const { copied, copy } = useCopyToClipboard()
    const [confirming, setConfirming] = useState(false)
    const phase = phaseOf(props.item, props.now)
    return (
        <div className="flex shrink-0 flex-nowrap items-center gap-2 overflow-x-auto border-b border-[var(--social-divider)] px-4 py-2 lg:px-6">
            <SettingChip<GalleryPeriod | ''>
                title={t('gallery.period.title')}
                valueLabel={`${t('gallery.period.title')} · ${phaseText(props.item, phase, props.now, t)}`}
                valueCandidates={[phaseText(props.item, phase, props.now, t)]}
                group={{
                    value: '',
                    onChange: (value) => { if (value) props.onSetPeriod(value) },
                    options: GALLERY_PERIODS.map((period) => ({
                        value: period,
                        label: t(`gallery.period.${period}`),
                        description: periodDays(period) === null ? t('gallery.period.foreverHint') : t('gallery.period.fromToday')
                    }))
                }}
            />
            <Chip onClick={() => void copy(props.item.shareUrl)} className="shrink-0 whitespace-nowrap">
                <span className="flex items-center gap-1.5">
                    {copied ? <CheckIcon className="h-3.5 w-3.5" /> : <ClipboardIcon className="h-3.5 w-3.5" />}
                    {copied ? t('gallery.copied') : t('gallery.copyLink')}
                </span>
            </Chip>
            <Chip onClick={() => setConfirming(true)} className="shrink-0 whitespace-nowrap text-[var(--social-danger)]">
                <span className="flex items-center gap-1.5">
                    <TrashIcon className="h-3.5 w-3.5" />
                    {t('gallery.remove')}
                </span>
            </Chip>
            <ConfirmDialog
                isOpen={confirming}
                onClose={() => setConfirming(false)}
                title={t('gallery.removeConfirm.title')}
                description={t('gallery.removeConfirm.body')}
                confirmLabel={t('gallery.remove')}
                confirmingLabel={t('gallery.remove')}
                onConfirm={async () => {
                    await props.onRemove()
                    setConfirming(false)
                }}
                isPending={props.removing}
                destructive
            />
        </div>
    )
}

function ReaderBody(props: { item: GalleryItem; hubUrl: (path: string) => string }) {
    return (
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-8 pt-2 lg:px-6">
            <ReportFrame key={props.item.reportId} token={tokenOf(props.item)} hubUrl={props.hubUrl} />
        </div>
    )
}

/**
 * The desktop reading room: the report slides in over the right of the wall, the wall stays in view behind a soft
 * scrim. Clicking the scrim or the close button goes back to the wall.
 */
export function GalleryReaderPanel(props: { item: GalleryItem; number?: string; now: number; hubUrl: (path: string) => string; onClose: () => void } & Actions) {
    const { t, locale } = useTranslation()
    const { item } = props
    return (
        <div className="absolute inset-0 z-30 flex justify-end">
            <button type="button" aria-label={t('gallery.close')} onClick={props.onClose} className="absolute inset-0 bg-[var(--scrim-soft)]" />
            <section
                aria-label={item.title}
                className="animate-panel-in relative flex h-full w-[min(820px,72%)] min-w-[480px] flex-col bg-[var(--social-surface)] shadow-[var(--shadow-panel)]"
            >
                <header className="flex h-[72px] shrink-0 items-center gap-2 border-b border-[var(--social-divider)] pl-6 pr-3">
                    <div className="min-w-0 flex-1">
                        <FitText kind="title" lines={1} text={item.title} className="gallery-serif text-body text-[var(--social-fg)]" />
                        <div className="text-caption text-[var(--social-fg-muted)]">
                            {props.number ? `${props.number} · ` : ''}
                            {t('gallery.reader.updated', { time: formatGalleryDate(item.updatedAt, locale, props.now) })}
                        </div>
                    </div>
                    <StarButton starred={item.starredAt !== null} onToggle={props.onToggleStar} variant="ghost" />
                    <IconButton size="sm" label={t('gallery.openExternal')} onClick={() => window.open(props.hubUrl(item.sharePath), '_blank', 'noopener')}>
                        <ExternalLinkIcon className="h-[18px] w-[18px]" />
                    </IconButton>
                    <IconButton size="sm" label={t('gallery.close')} onClick={props.onClose}>
                        <CloseIcon className="h-[18px] w-[18px]" />
                    </IconButton>
                </header>
                <ReaderToolbar {...props} />
                <ReaderBody item={item} hubUrl={props.hubUrl} />
            </section>
        </div>
    )
}

/** The phone reader: a full-screen page with the same toolbar. */
export function GalleryReaderPage(props: { item: GalleryItem; now: number; hubUrl: (path: string) => string; onBack: () => void } & Actions) {
    const { t, locale } = useTranslation()
    const { item } = props
    return (
        <div className="flex h-full min-h-0 flex-col bg-[var(--social-surface)]">
            <SubPageHeader
                title={item.title}
                subtitle={t('gallery.reader.updated', { time: formatGalleryDate(item.updatedAt, locale, props.now) })}
                onBack={props.onBack}
                actions={(
                    <>
                        <StarButton starred={item.starredAt !== null} onToggle={props.onToggleStar} variant="ghost" />
                        <IconButton label={t('gallery.openExternal')} onClick={() => window.open(props.hubUrl(item.sharePath), '_blank', 'noopener')}>
                            <ExternalLinkIcon className="h-5 w-5" />
                        </IconButton>
                    </>
                )}
            />
            <ReaderToolbar {...props} />
            <ReaderBody item={item} hubUrl={props.hubUrl} />
        </div>
    )
}
