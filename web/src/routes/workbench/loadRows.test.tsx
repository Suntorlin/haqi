import { describe, expect, it } from 'vitest'
import type { Employee, EmployeeOverviewRow } from '@/types/api'
import { render } from '@testing-library/react'
import { Count, countText, employeeOffline, loadRows } from './Dashboard'
import type { WorkItem, WorkbenchModel } from './model'

const emp = (id: string, status: Employee['status'] = 'active') => ({ id, name: id, status }) as Employee
const item = (ownerId: string | null, state: WorkItem['state'], at: number) => ({ id: `${ownerId}-${state}-${at}`, ownerId, state, at, thinking: false }) as WorkItem
const ov = (employeeId: string, patch: Partial<EmployeeOverviewRow> = {}): EmployeeOverviewRow => ({
    employeeId, name: employeeId, status: 'active', lastLogAt: null, inboxCount: 0, openIssueCount: 0, memoryCount: 0, memoryNewToday: 0, recentMemories: [], ...patch
})

describe('loadRows', () => {
    it('sorts by "needs you", then in progress, then clones running, then the most recent first; hides retired, puts unassigned then paused last', () => {
        const model: WorkbenchModel = {
            items: [item('a', 'need', 100), item('b', 'need', 50), item('b', 'need', 60), item('c', 'running', 300), item('d', 'running', 200), item('e', 'running', 100), item('e', 'running', 110), item(null, 'running', 10)],
            stale: 0,
            liveClones: new Map([['f', [{}] as never]])
        }
        const employees = [emp('a'), emp('b'), emp('c'), emp('d'), emp('e'), emp('f'), emp('p'), emp('r')]
        const overviewById = new Map([
            ['p', ov('p', { status: 'paused' })],
            ['r', ov('r', { status: 'retired' })],
            ['c', ov('c', { lastLogAt: 400 })]
        ])
        const rows = loadRows({ model, employees, overviewById })
        expect(rows.map((row) => row.ownerId)).toEqual(['b', 'a', 'e', 'c', 'd', 'f', null, 'p'])
        expect(rows.find((row) => row.ownerId === 'c')?.lastAt).toBe(400)
        expect(rows.find((row) => row.ownerId === 'p')?.paused).toBe(true)
        expect(rows.find((row) => row.ownerId === 'p')?.lastAt).toBeNull()
    })

    it('falls back to the employee status when the hub has no overview', () => {
        const model: WorkbenchModel = { items: [], stale: 0, liveClones: new Map() }
        const rows = loadRows({ model, employees: [emp('a'), emp('r', 'retired'), emp('p', 'paused')], overviewById: new Map() })
        expect(rows.map((row) => [row.ownerId, row.paused, row.overview])).toEqual([['a', false, null], ['p', true, null]])
    })
})

describe('countText', () => {
    it('writes "—" for 0 and for no value, never a bare 0', () => {
        expect(countText(0)).toBe('—')
        expect(countText(null)).toBe('—')
        expect(countText(undefined)).toBe('—')
        expect(countText(7)).toBe('7')
    })
})

describe('Count', () => {
    it('renders 0 as "—" in the tertiary ink and other numbers in the primary ink', () => {
        const zero = render(<Count n={0} />).container.firstElementChild!
        expect(zero.textContent).toBe('—')
        expect(zero.className).toContain('text-[var(--social-fg-subtle)]')
        const three = render(<Count n={3} />).container.firstElementChild!
        expect(three.textContent).toBe('3')
        expect(three.className).toContain('text-[var(--social-fg)]')
    })
})

describe('employeeOffline', () => {
    const data = (patch: { status?: Employee['status']; mainActive?: boolean; clones?: number }) => {
        const e = { ...emp('e1', patch.status ?? 'active'), mainSessionId: 'main' } as Employee
        return {
            employeesById: new Map([['e1', e]]),
            overviewById: new Map<string, EmployeeOverviewRow>(),
            sessions: patch.mainActive === undefined ? [] : [{ id: 'main', active: patch.mainActive }] as never,
            model: { items: [], stale: 0, liveClones: new Map([['e1', Array.from({ length: patch.clones ?? 0 }) as never]]) } as WorkbenchModel
        }
    }
    it('is online while the main session or a clone is live, like the session list', () => {
        expect(employeeOffline('e1', data({ mainActive: true }))).toBe(false)
        expect(employeeOffline('e1', data({ mainActive: false, clones: 1 }))).toBe(false)
    })
    it('counts any live session tagged with the employee, not only the registered main session', () => {
        const d = data({ mainActive: false })
        d.sessions = [{ id: 'main', active: false }, { id: 'other', active: true, metadata: { tags: ['employee:e1'] } }] as never
        expect(employeeOffline('e1', d)).toBe(false)
        d.sessions = [{ id: 'other', active: false, metadata: { employeeId: 'e1' } }] as never
        expect(employeeOffline('e1', d)).toBe(true)
    })
    it('is offline with nothing live, and always when paused', () => {
        expect(employeeOffline('e1', data({ mainActive: false }))).toBe(true)
        expect(employeeOffline('e1', data({}))).toBe(true)
        expect(employeeOffline('e1', data({ status: 'paused', mainActive: true }))).toBe(true)
    })
})
