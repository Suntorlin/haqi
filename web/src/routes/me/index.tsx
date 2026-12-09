import { useNavigate } from '@tanstack/react-router'
import { MobilePageHeader } from '@/components/mobile/MobileTabBar'
import { TabScreen } from '@/components/mobile/TabScreen'
import { DesktopSplitView } from '@/components/mobile/DesktopSplitView'
import { GalleryIcon, MemoryIcon, RefreshIcon, SlidersIcon } from '@/components/mobile/icons'
import { Orb } from '@/components/mobile/SessionAvatar'
import { EmptyState } from '@/components/ui/EmptyState'
import { ListGroup, ListRow } from '@/components/ui/ListRow'
import { useIsMobileLayout } from '@/hooks/useIsMobileLayout'
import { useTranslation } from '@/lib/use-translation'

const ROW_ICON_CLASS = 'h-[22px] w-[22px]'

/**
 * 我: the fifth tab (modlist B4). Memory, gallery and loops lost their tabs and are rows here,
 * with settings in a group of its own below them.
 */
export default function MePage() {
    const { t } = useTranslation()
    const navigate = useNavigate()
    const isMobileLayout = useIsMobileLayout()

    const list = (
        <div className="mx-auto flex w-full max-w-content flex-col gap-6 px-5 pb-6 pt-1">
            <ListGroup>
                <ListRow
                    icon={<MemoryIcon filled={false} className={ROW_ICON_CLASS} />}
                    title={t('mobile.tab.memory')}
                    onClick={() => navigate({ to: '/memory' })}
                />
                <ListRow
                    icon={<GalleryIcon filled={false} className={ROW_ICON_CLASS} />}
                    title={t('mobile.tab.gallery')}
                    onClick={() => navigate({ to: '/gallery' })}
                />
                <ListRow
                    icon={<RefreshIcon className={ROW_ICON_CLASS} />}
                    title={t('mobile.tab.loops')}
                    onClick={() => navigate({ to: '/review-loops' })}
                />
            </ListGroup>
            <ListGroup>
                <ListRow
                    icon={<SlidersIcon className={ROW_ICON_CLASS} />}
                    title={t('settings.title')}
                    onClick={() => navigate({ to: '/settings' })}
                />
            </ListGroup>
        </div>
    )

    if (isMobileLayout) {
        return (
            <TabScreen tab="me" title={t('mobile.tab.me')} contentWidth>
                {list}
            </TabScreen>
        )
    }

    return (
        <DesktopSplitView
            listVisible
            list={(
                <>
                    <MobilePageHeader title={t('mobile.tab.me')} />
                    <div className="min-h-0 flex-1 overflow-y-auto">{list}</div>
                </>
            )}
        >
            <EmptyState
                variant="page"
                className="h-full py-0"
                illustration={<Orb seed="haqi" size={76} />}
                title={t('mePage.pick')}
            />
        </DesktopSplitView>
    )
}
