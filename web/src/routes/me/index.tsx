import { Navigate, useNavigate } from '@tanstack/react-router'
import { MobilePageHeader } from '@/components/mobile/MobileTabBar'
import { TabScreen } from '@/components/mobile/TabScreen'
import { GalleryIcon, MemoryIcon, RefreshIcon, SlidersIcon } from '@/components/mobile/icons'
import { ListGroup, ListRow } from '@/components/ui/ListRow'
import { useIsMobileLayout } from '@/hooks/useIsMobileLayout'
import { useTranslation } from '@/lib/use-translation'
import { ME_SUBPAGE_ROUTES, readLastMeSubpage } from '@/lib/me-subpage'

const ROW_ICON_CLASS = 'h-[22px] w-[22px]'

/**
 * 我: the fifth tab (modlist B4). Memory, gallery and loops lost their tabs and are rows here,
 * with settings in a group of its own below them. Phone only: on desktop /me opens the page used last.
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
            <TabScreen tab="me" title={t('mobile.tab.me')} bare contentWidth>
                {list}
            </TabScreen>
        )
    }

    // Desktop has no 我 page: the rail lists its pages under 我, and /me opens the one used last.
    return <Navigate to={ME_SUBPAGE_ROUTES[readLastMeSubpage()]} replace />
}
