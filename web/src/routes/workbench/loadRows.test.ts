import { describe, expect, it } from 'vitest'
import type { Employee, EmployeeOverviewRow } from '@/types/api'
import { loadRows } from './Dashboard'
import type { WorkItem, WorkbenchModel } from './model'

const emp = (id: string, status: Employee['status'] = 'active') => ({ id, name: id, status }) as Employee
const item = (ownerId: string | null, state: WorkItem['state'], at: number) => ({ id: `${ownerId}-${state}-${at}`, ownerId, state, at, thinking: false }) as WorkItem
const ov = (employeeId: string, patch: Partial<EmployeeOverviewRow> = {}): EmployeeOverviewRow => ({
    employeeId, name: employeeId, status: 'active', lastLogAt: null, inboxCount: 0, openIssueCount: 0, memoryCount: 0, memoryNewToday: 0, recentMemories: [], ...patch
})

describe('loadRows', () => {
    it('sorts by "needs you", then the quietest first; hides retired, puts unassigned then paused last', () => {
        const model: WorkbenchModel = {
            items: [item('a', 'need', 100), item('b', 'need', 50), item('b', 'need', 60), item('c', 'running', 300), item('d', 'running', 200), item(null, 'running', 10)],
            stale: 0,
            liveClones: new Map()
        }
        const employees = [emp('a'), emp('b'), emp('c'), emp('d'), emp('p'), emp('r')]
        const overviewById = new Map([
            ['p', ov('p', { status: 'paused' })],
            ['r', ov('r', { status: 'retired' })],
            ['c', ov('c', { lastLogAt: 400 })]
        ])
        const rows = loadRows({ model, employees, overviewById })
        expect(rows.map((row) => row.ownerId)).toEqual(['b', 'a', 'd', 'c', null, 'p'])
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
