import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from '@/lib/use-translation'
import { DesktopPaneHeader } from '@/components/mobile/DesktopPaneHeader'
import { MobilePageHeader } from '@/components/mobile/MobileTabBar'
import { TabScreen } from '@/components/mobile/TabScreen'
import { SegmentedControl } from '@/components/ui/FormControls'
import { Dashboard } from './Dashboard'
import type { WorkItem, WorkState } from './model'
import type { Owner } from './parts'
import { DecisionSheet, WorkbenchList, WorkbenchSubtitle, type Filter, type WorkbenchData } from './Workbench'

const STORAGE_KEY = 'hapi.workbench.view'
type Saved = { filter: Filter; owner: Owner; view: 'list' | 'dash' }

function readSaved(): Saved {
    try {
        const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Saved> | null
        return { filter: saved?.filter ?? 'need', owner: saved?.owner ?? null, view: saved?.view === 'dash' ? 'dash' : 'list' }
    } catch {
        return { filter: 'need', owner: null, view: 'list' }
    }
}

/**
 * What the workbench shows: the chip, the owner, phone list or overview, and the decision sheet. Chip, owner and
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
        if (next) setFilter('all')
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
}

function list(props: ScreenProps, isMobile: boolean) {
    const { state } = props
    return (
        <WorkbenchList
            data={props.data}
            filter={state.filter}
            onFilter={(filter) => { state.setFilter(filter); state.setView('list') }}
            owner={state.owner}
            onOwner={state.setOwner}
            isMobile={isMobile}
            selectedId={props.selectedId ?? null}
            onOpen={props.onOpen}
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
            onOwner={(ownerId) => { state.setOwner({ ownerId }); state.setView('list') }}
        />
    )
}

/** Phone: the tab screen with a "事情 / 概览" switch under the header; decisions open as a sheet. */
export function WorkbenchMobile(props: ScreenProps & { overlays?: ReactNode; onOpenTask: (taskId: string) => void }) {
    const { state } = props
    const { t } = useTranslation()
    return (
        <TabScreen
            tab="groups"
            title={t('workbench.title')}
            subtitle={<WorkbenchSubtitle model={props.data.model} />}
            actions={props.actions}
            overlays={(
                <>
                    {props.overlays}
                    <DecisionSheet data={props.data} item={state.sheet} onClose={() => state.setSheet(null)} onOpenTask={props.onOpenTask} />
                </>
            )}
        >
            <div className="px-5 pb-3">
                <SegmentedControl
                    label={t('workbench.view.label')}
                    value={state.view}
                    options={[{ value: 'list', label: t('workbench.view.list') }, { value: 'dash', label: t('workbench.view.overview') }]}
                    onChange={state.setView}
                />
            </div>
            {state.view === 'dash' ? dashboard(props, true) : list(props, true)}
        </TabScreen>
    )
}

/** Desktop list column: the page header and the scrolling list. */
export function WorkbenchDesktopList(props: ScreenProps) {
    const { t } = useTranslation()
    return (
        <>
            <MobilePageHeader title={t('workbench.title')} subtitle={<WorkbenchSubtitle model={props.data.model} />} actions={props.actions} />
            <div className="min-h-0 flex-1 overflow-y-auto">{list(props, false)}</div>
        </>
    )
}

/** Desktop right pane when nothing is open: the overview. */
export function WorkbenchOverviewPane(props: Omit<ScreenProps, 'actions'>) {
    const { t } = props.data
    const lang = typeof document !== 'undefined' ? document.documentElement.lang || undefined : undefined
    const date = new Date(props.data.now).toLocaleDateString(lang, { month: 'long', day: 'numeric' })
    return (
        <div className="flex h-full min-h-0 flex-col">
            <DesktopPaneHeader title={t('workbench.view.overview')} subtitle={t('workbench.overview.subtitle', { date, n: props.data.employees.length })} />
            <div className="min-h-0 flex-1 overflow-y-auto">{dashboard({ ...props, actions: null }, false)}</div>
        </div>
    )
}
