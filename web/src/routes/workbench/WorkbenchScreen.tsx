import { useState, type ReactNode } from 'react'
import { DesktopPaneHeader } from '@/components/mobile/DesktopPaneHeader'
import { MobilePageHeader } from '@/components/mobile/MobileTabBar'
import { TabScreen } from '@/components/mobile/TabScreen'
import { SegmentedControl } from '@/components/ui/FormControls'
import { Dashboard } from './Dashboard'
import type { WorkItem, WorkState } from './model'
import type { Owner } from './parts'
import { DecisionSheet, WorkbenchList, WorkbenchSubtitle, type Filter, type WorkbenchData } from './Workbench'

/** What the workbench shows: the chip, the owner, phone list or overview, and the decision sheet. */
export function useWorkbenchState() {
    const [filter, setFilter] = useState<Filter>('need')
    const [owner, setOwnerState] = useState<Owner>(null)
    const [view, setView] = useState<'list' | 'dash'>('list')
    const [sheet, setSheet] = useState<WorkItem | null>(null)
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

const TITLE = '工作台'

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
export function WorkbenchMobile(props: ScreenProps & { overlays?: ReactNode }) {
    const { state } = props
    return (
        <TabScreen
            tab="groups"
            title={TITLE}
            subtitle={<WorkbenchSubtitle model={props.data.model} />}
            actions={props.actions}
            overlays={(
                <>
                    {props.overlays}
                    <DecisionSheet data={props.data} item={state.sheet} onClose={() => state.setSheet(null)} />
                </>
            )}
        >
            <div className="px-5 pb-3">
                <SegmentedControl
                    label="工作台视图"
                    value={state.view}
                    options={[{ value: 'list', label: '事情' }, { value: 'dash', label: '概览' }]}
                    onChange={state.setView}
                />
            </div>
            {state.view === 'dash' ? dashboard(props, true) : list(props, true)}
        </TabScreen>
    )
}

/** Desktop list column: the page header and the scrolling list. */
export function WorkbenchDesktopList(props: ScreenProps) {
    return (
        <>
            <MobilePageHeader title={TITLE} subtitle={<WorkbenchSubtitle model={props.data.model} />} actions={props.actions} />
            <div className="min-h-0 flex-1 overflow-y-auto">{list(props, false)}</div>
        </>
    )
}

/** Desktop right pane when nothing is open: the overview. */
export function WorkbenchOverviewPane(props: Omit<ScreenProps, 'actions'>) {
    const date = new Date(props.data.now)
    return (
        <div className="flex h-full min-h-0 flex-col">
            <DesktopPaneHeader title="概览" subtitle={`${date.getMonth() + 1} 月 ${date.getDate()} 日 · ${props.data.employees.length} 位员工`} />
            <div className="min-h-0 flex-1 overflow-y-auto">{dashboard({ ...props, actions: null }, false)}</div>
        </div>
    )
}
