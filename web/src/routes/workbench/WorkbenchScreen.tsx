import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from '@/lib/use-translation'
import { MobilePageHeader } from '@/components/mobile/MobileTabBar'
import { TabScreen } from '@/components/mobile/TabScreen'
import { Dashboard } from './Dashboard'
import type { WorkItem, WorkState } from './model'
import type { Owner } from './parts'
import { DecisionSheet, WorkbenchList, WorkbenchSubtitle, urgentAttention, type Filter, type WorkbenchData } from './Workbench'

const STORAGE_KEY = 'hapi.workbench.view'
type Saved = { filter: Filter; owner: Owner; view: 'list' | 'dash' }

function readSaved(): Saved {
    try {
        const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Saved> | null
        // "概览" is picked on the first visit (W7).
        return { filter: saved?.filter ?? 'need', owner: saved?.owner ?? null, view: saved?.view === 'list' ? 'list' : 'dash' }
    } catch {
        return { filter: 'need', owner: null, view: 'dash' }
    }
}

/**
 * What the workbench shows: the chip ("概览" or a list chip), the owner, and the decision sheet. Chip, owner and
 * view live in sessionStorage, so coming back from a chat finds the list as it was.
 */
export function useWorkbenchState() {
    const [saved] = useState(readSaved)
    const [filter, setFilter] = useState<Filter>(saved.filter)
    const [owner, setOwnerState] = useState<Owner>(saved.owner)
    const [view, setView] = useState<'list' | 'dash'>(saved.view)
    const [sheet, setSheet] = useState<WorkItem | null>(null)
    useEffect(() => {
        try {
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ filter, owner, view }))
        } catch {
            // Private mode: the view resets, nothing else breaks.
        }
    }, [filter, owner, view])
    const setOwner = (next: Owner) => {
        setOwnerState(next)
        if (next) {
            setFilter('all')
            setView('list')
        }
    }
    return { filter, setFilter, owner, setOwner, view, setView, sheet, setSheet }
}

export type WorkbenchState = ReturnType<typeof useWorkbenchState>

type ScreenProps = {
    data: WorkbenchData
    state: WorkbenchState
    onOpen: (item: WorkItem) => void
    actions: ReactNode
    selectedId?: string | null
    /** The "概览" chip; the desktop also closes an open thing. Defaults to switching the view. */
    onDashboard?: () => void
    /** Right-click or long-press on a task row opens the task menu. */
    onItemMenu?: (item: WorkItem, point: { x: number; y: number }) => void
}

function list(props: ScreenProps, isMobile: boolean, dashboardView?: ReactNode, part?: 'all' | 'chips' | 'body') {
    const { state } = props
    return (
        <WorkbenchList
            data={props.data}
            filter={state.filter}
            onFilter={(filter) => { state.setFilter(filter); state.setView('list') }}
            owner={state.owner}
            onOwner={state.setOwner}
            view={state.view}
            onDashboard={props.onDashboard ?? (() => state.setView('dash'))}
            dashboard={dashboardView}
            isMobile={isMobile}
            selectedId={props.selectedId ?? null}
            onOpen={props.onOpen}
            onItemMenu={props.onItemMenu}
            part={part}
        />
    )
}

function dashboard(props: ScreenProps, compact: boolean) {
    const { state } = props
    return (
        <Dashboard
            data={props.data}
            compact={compact}
            onFilter={(filter: WorkState) => { state.setFilter(filter); state.setOwner(null); state.setView('list') }}
            onOpen={props.onOpen}
            onOwner={(ownerId) => state.setOwner({ ownerId })}
        />
    )
}

/**
 * Phone: the tab screen; "概览" is the first chip and the overview stands where the list was (W7 merged the old
 * "事情 / 概览" switch into it). Decisions open as a sheet.
 */
export function WorkbenchMobile(props: ScreenProps & { overlays?: ReactNode; onOpenTask: (taskId: string) => void }) {
    const { state } = props
    const { t } = useTranslation()
    return (
        <TabScreen
            tab="groups"
            title={t('workbench.title')}
            subtitle={<WorkbenchSubtitle model={props.data.model} ledger={urgentAttention(props.data)} />}
            actions={props.actions}
            overlays={(
                <>
                    {props.overlays}
                    <DecisionSheet data={props.data} item={state.sheet} onClose={() => state.setSheet(null)} onOpenTask={props.onOpenTask} />
                </>
            )}
        >
            {list(props, true, dashboard(props, true))}
        </TabScreen>
    )
}

/**
 * Desktop split head (W19): the page header and the chip row, rendered once above the list column and the overview.
 * They stay put while the split moves; only the bodies below fade. Its width follows the list edge.
 */
export function WorkbenchDesktopHead(props: ScreenProps) {
    const { t } = useTranslation()
    return (
        <>
            <MobilePageHeader fill title={t('workbench.title')} subtitle={<WorkbenchSubtitle model={props.data.model} ledger={urgentAttention(props.data)} />} actions={props.actions} />
            {list(props, false, undefined, 'chips')}
        </>
    )
}

/** Desktop list column: the scrolling list under the split head. */
export function WorkbenchDesktopList(props: ScreenProps) {
    return <div className="min-h-0 flex-1 overflow-y-auto">{list(props, false, undefined, 'body')}</div>
}

/** Desktop "概览" (W8): the overview takes the whole width under the split head. */
export function WorkbenchOverviewPane(props: ScreenProps) {
    return <div className="h-full overflow-y-auto">{list(props, false, dashboard(props, false), 'body')}</div>
}
