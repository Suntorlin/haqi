import type { Employee, SessionSummary, TaskView } from '@/types/api'
import { isTaskOpen } from '@/lib/tasks'

/**
 * Folding a digital employee's sessions into one row of the session list.
 *
 * The employee's main session is the parent row. Task sessions, clones and earlier main sessions fold under it,
 * whatever folder they run in. A child that waits on the user stays visible under the parent while it is folded.
 */

/** A child's section under the parent: one per task, then clones, finished tasks and earlier main sessions. */
export type FoldSectionKind = 'task' | 'clones' | 'done-tasks' | 'past-mains'

export type FoldChildState = 'waiting' | 'running' | 'queued' | 'done' | 'stopped' | 'idle'

export type FoldChild = {
    session: SessionSummary
    /** One character for the small avatar: 规 / 执 / 合 / 评 / 返 / 修 / 分 / 主 / 任. */
    role: string
    state: FoldChildState
}

export type FoldSection = {
    key: string
    kind: FoldSectionKind
    /** The task of a task section. */
    task: TaskView | null
    children: FoldChild[]
    /** Done subtasks / all subtasks of a task section. */
    progress: { done: number; total: number } | null
    /** Open tasks and any section with a child waiting on the user start open. */
    defaultOpen: boolean
}

export type EmployeeFamily = {
    employee: Employee
    /** The parent row's session; a stub session when the employee has no main session in the list. */
    parent: SessionSummary
    /** True when `parent` is a stub that stands for the employee page. */
    stub: boolean
    children: FoldChild[]
    sections: FoldSection[]
    /** Children that wait on the user (live approval requests). */
    attention: FoldChild[]
    /** Children online now. */
    running: number
}

export type EmployeeFold = {
    /** The list without folded children; stub parents included. */
    sessions: SessionSummary[]
    /** Families keyed by the parent row's session id. */
    families: Map<string, EmployeeFamily>
    /** Parent row id of every folded child. */
    parentOf: Map<string, string>
}

export const EMPLOYEE_STUB_PREFIX = 'employee-stub:'

const CLONE_TAG = 'employee-clone'
const ROLE_PREFIXES: Array<[RegExp, string]> = [
    [/^规划/, '规'],
    [/^执行/, '执'],
    [/^合并/, '合'],
    [/^评审/, '评'],
    [/^返工/, '返'],
    [/^修复/, '修']
]
/** Titles the task service gives its sessions: "执行 · …", "返工 1 · …". */
const TASK_TITLE = /^(规划|执行|合并|评审|返工|修复)(\s*\d+)?\s*·/

export function isEmployeeStub(sessionId: string): boolean {
    return sessionId.startsWith(EMPLOYEE_STUB_PREFIX)
}

export function employeeIdOfSession(session: SessionSummary): string | null {
    const direct = session.metadata?.employeeId
    if (direct) return direct
    const tag = session.metadata?.tags?.find((value) => /^employee:[^:]+$/.test(value))
    return tag ? tag.slice('employee:'.length) : null
}

function titleOf(session: SessionSummary): string {
    return session.metadata?.name?.trim() ?? ''
}

/** The title without the employee prefix the hub adds to clones: "🧭 Sanatouter · 模型验证" → "模型验证". */
export function bareTitle(session: SessionSummary, employee: Employee): string {
    const title = titleOf(session)
    const prefix = `${employee.emoji ? `${employee.emoji} ` : ''}${employee.name} · `
    return title.startsWith(prefix) ? title.slice(prefix.length) : title
}

function isClone(session: SessionSummary): boolean {
    return session.metadata?.tags?.includes(CLONE_TAG) ?? false
}

function roleOf(session: SessionSummary, employee: Employee, kind: FoldSectionKind): string {
    if (kind === 'clones') return '分'
    if (kind === 'past-mains') return '主'
    const title = bareTitle(session, employee)
    for (const [pattern, role] of ROLE_PREFIXES) if (pattern.test(title)) return role
    return '任'
}

function liveWaiting(session: SessionSummary): boolean {
    return session.active && session.pendingRequestsCount > 0
}

function childState(session: SessionSummary, task: TaskView | null): FoldChildState {
    if (liveWaiting(session)) return 'waiting'
    if (session.active) return 'running'
    const subtask = task?.run?.subtasks.find((item) => item.sessionId === session.id)
    if (subtask?.state === 'waiting') return 'queued'
    if (subtask?.state === 'stopped' || subtask?.state === 'stuck') return 'stopped'
    if (subtask?.state === 'done') return 'done'
    if (task && !isTaskOpen(task)) return 'done'
    // A planner that went quiet after the plan: the task has moved on, so its part is done.
    if (task?.run && task.run.phase !== 'planning' && !subtask) return 'done'
    return 'idle'
}

const byRecency = (a: SessionSummary, b: SessionSummary) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)
const byCreation = (a: SessionSummary, b: SessionSummary) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)

function pickParent(employee: Employee, own: SessionSummary[], taskOf: Map<string, TaskView>): SessionSummary | null {
    if (employee.mainSessionId) {
        const main = own.find((session) => session.id === employee.mainSessionId)
        if (main) return main
    }
    const earlier = own
        .filter((session) => !isClone(session) && !taskOf.has(session.id) && !TASK_TITLE.test(titleOf(session)))
        .sort(byRecency)
    return earlier[0] ?? null
}

function stubSession(employee: Employee, own: SessionSummary[]): SessionSummary {
    const latest = [...own].sort(byRecency)[0]
    return {
        id: `${EMPLOYEE_STUB_PREFIX}${employee.id}`,
        createdAt: latest?.createdAt ?? employee.createdAt,
        active: false,
        thinking: false,
        activeAt: latest?.activeAt ?? employee.updatedAt,
        updatedAt: latest?.updatedAt ?? employee.updatedAt,
        metadata: {
            name: `${employee.emoji ? `${employee.emoji} ` : ''}${employee.name}`,
            path: employee.directory,
            machineId: employee.machineId,
            employeeId: employee.id
        },
        todoProgress: null,
        pendingRequestsCount: 0
    }
}

/** The newest task a session belongs to, so a session in two tasks lands in one section. */
function taskBySession(tasks: readonly TaskView[]): Map<string, TaskView> {
    const map = new Map<string, TaskView>()
    for (const task of [...tasks].sort((a, b) => a.createdAt - b.createdAt)) {
        for (const member of task.members) map.set(member.sessionId, task)
        for (const subtask of task.run?.subtasks ?? []) if (subtask.sessionId) map.set(subtask.sessionId, task)
    }
    return map
}

function buildSections(employee: Employee, children: SessionSummary[], taskOf: Map<string, TaskView>): FoldSection[] {
    const openTasks = new Map<string, { task: TaskView; sessions: SessionSummary[] }>()
    const clones: SessionSummary[] = []
    const doneTasks: Array<{ session: SessionSummary; task: TaskView | null }> = []
    const pastMains: SessionSummary[] = []
    for (const session of children) {
        const task = taskOf.get(session.id) ?? null
        if (task && isTaskOpen(task)) {
            const entry = openTasks.get(task.id) ?? { task, sessions: [] }
            entry.sessions.push(session)
            openTasks.set(task.id, entry)
        } else if (task) {
            doneTasks.push({ session, task })
        } else if (isClone(session)) {
            clones.push(session)
        } else if (TASK_TITLE.test(bareTitle(session, employee))) {
            // A task session whose task the list does not know (an old or deleted task).
            doneTasks.push({ session, task: null })
        } else {
            pastMains.push(session)
        }
    }

    const sections: FoldSection[] = []
    const withState = (sessions: SessionSummary[], kind: FoldSectionKind, task: (session: SessionSummary) => TaskView | null): FoldChild[] =>
        sessions.map((session) => ({ session, role: roleOf(session, employee, kind), state: childState(session, task(session)) }))
    const finish = (section: Omit<FoldSection, 'defaultOpen'> & { open: boolean }): FoldSection => {
        const { open, ...rest } = section
        return { ...rest, defaultOpen: open || rest.children.some((child) => child.state === 'waiting') }
    }

    const openEntries = [...openTasks.values()].sort((a, b) => b.task.createdAt - a.task.createdAt)
    for (const { task, sessions } of openEntries) {
        const subtasks = task.run?.subtasks ?? []
        sections.push(finish({
            key: `task:${task.id}`,
            kind: 'task',
            task,
            // Planner → executors → merge → review: the order they were started in.
            children: withState([...sessions].sort(byCreation), 'task', () => task),
            progress: subtasks.length > 0
                ? { done: subtasks.filter((subtask) => subtask.state === 'done').length, total: subtasks.length }
                : null,
            open: true
        }))
    }
    if (clones.length > 0) {
        sections.push(finish({ key: 'clones', kind: 'clones', task: null, children: withState(clones.sort(byRecency), 'clones', () => null), progress: null, open: false }))
    }
    if (doneTasks.length > 0) {
        const sessions = doneTasks.map((entry) => entry.session).sort(byRecency)
        const tasks = new Map(doneTasks.map((entry) => [entry.session.id, entry.task]))
        sections.push(finish({ key: 'done-tasks', kind: 'done-tasks', task: null, children: withState(sessions, 'done-tasks', (session) => tasks.get(session.id) ?? null), progress: null, open: false }))
    }
    if (pastMains.length > 0) {
        sections.push(finish({ key: 'past-mains', kind: 'past-mains', task: null, children: withState(pastMains.sort(byRecency), 'past-mains', () => null), progress: null, open: false }))
    }
    return sections
}

/**
 * Folds each employee's sessions under one parent row. Sessions of no employee, and employees with a single session,
 * pass through unchanged.
 */
export function foldEmployeeSessions(
    sessions: readonly SessionSummary[],
    employees: readonly Employee[],
    tasks: readonly TaskView[]
): EmployeeFold {
    const byEmployee = new Map<string, SessionSummary[]>()
    for (const session of sessions) {
        const employeeId = employeeIdOfSession(session)
        if (!employeeId) continue
        byEmployee.set(employeeId, [...(byEmployee.get(employeeId) ?? []), session])
    }
    const taskOf = taskBySession(tasks)
    const families = new Map<string, EmployeeFamily>()
    const parentOf = new Map<string, string>()
    const folded = new Set<string>()
    const stubs: SessionSummary[] = []

    for (const employee of employees) {
        const own = byEmployee.get(employee.id)
        if (!own || own.length === 0) continue
        const found = pickParent(employee, own, taskOf)
        const parent = found ?? stubSession(employee, own)
        const childSessions = own.filter((session) => session.id !== parent.id)
        if (childSessions.length === 0) continue
        const sections = buildSections(employee, childSessions, taskOf)
        const children = sections.flatMap((section) => section.children)
        const family: EmployeeFamily = {
            employee,
            parent,
            stub: !found,
            children,
            sections,
            attention: children.filter((child) => child.state === 'waiting'),
            running: childSessions.filter((session) => session.active).length
        }
        families.set(parent.id, family)
        for (const session of childSessions) {
            parentOf.set(session.id, parent.id)
            folded.add(session.id)
        }
        if (!found) stubs.push(parent)
    }

    return {
        sessions: [...sessions.filter((session) => !folded.has(session.id)), ...stubs],
        families,
        parentOf
    }
}

/** A parent row counts as online while its own session or any child is online. */
export function familyOnline(session: SessionSummary, family: EmployeeFamily | undefined): boolean {
    return session.active || (family?.running ?? 0) > 0
}

// ─── Fold state (per employee, kept in localStorage) ─────────────────────────────

export type FamilyFoldState = { expanded?: boolean; sections?: Record<string, boolean> }
export type FoldStateMap = Record<string, FamilyFoldState>

const STORAGE_KEY = 'haqi.employeeFold.v1'

export function loadFoldState(): FoldStateMap {
    try {
        const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY)
        const parsed = raw ? JSON.parse(raw) as unknown : null
        return parsed && typeof parsed === 'object' ? parsed as FoldStateMap : {}
    } catch {
        return {}
    }
}

export function persistFoldState(state: FoldStateMap): void {
    try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    } catch {
        // Private mode or a full quota: the fold state just does not survive a reload.
    }
}

/** One row under a parent: a section header, a child inside an open section, or a waiting child while folded. */
export type FamilyRow =
    | { kind: 'section'; section: FoldSection; open: boolean }
    | { kind: 'child'; child: FoldChild; bubble: boolean }

/**
 * The rows under one parent. Folded: only the children that wait on the user (they bubble up). Unfolded: each
 * section header, and the children of the open sections. A selected child unfolds its family and its section.
 */
export function familyRows(family: EmployeeFamily, state: FamilyFoldState | undefined, selectedSessionId?: string | null): FamilyRow[] {
    const selectedSection = selectedSessionId
        ? family.sections.find((section) => section.children.some((child) => child.session.id === selectedSessionId))
        : undefined
    const expanded = state?.expanded ?? Boolean(selectedSection)
    if (!expanded && !selectedSection) {
        return family.attention.map((child) => ({ kind: 'child', child, bubble: true }))
    }
    const rows: FamilyRow[] = []
    for (const section of family.sections) {
        const open = section === selectedSection ? true : state?.sections?.[section.key] ?? section.defaultOpen
        rows.push({ kind: 'section', section, open })
        if (open) for (const child of section.children) rows.push({ kind: 'child', child, bubble: false })
    }
    return rows
}

export function isFamilyExpanded(family: EmployeeFamily, state: FamilyFoldState | undefined, selectedSessionId?: string | null): boolean {
    if (state?.expanded !== undefined) return state.expanded
    return Boolean(selectedSessionId && family.children.some((child) => child.session.id === selectedSessionId))
}

/** Parents with a waiting child go first; the rest keep their order. */
export function attentionFirst(sessions: SessionSummary[], families: Map<string, EmployeeFamily>): SessionSummary[] {
    const waiting = sessions.filter((session) => (families.get(session.id)?.attention.length ?? 0) > 0)
    if (waiting.length === 0) return sessions
    return [...waiting, ...sessions.filter((session) => !waiting.includes(session))]
}
