import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ApiClient } from '@/api/client'
import type { EmployeeAttentionCounts, EmployeeAttentionItem, EmployeeLedger, GlobalLedger } from '@/types/api'
import { queryKeys } from '@/lib/query-keys'

/** Reports and messages carry no employee event, so the ledger polls. An old hub without the routes answers 404: no badges. */
const POLL_MS = 60_000

/** 待你拍板 / 报告未看 / 没收尾 counts of every employee, for the staff list and the pinned row. */
export function useEmployeesAttention(api: ApiClient | null) {
    const { data } = useQuery({
        queryKey: queryKeys.employeesAttention,
        queryFn: async () => {
            if (!api) throw new Error('No API client')
            return (await api.getEmployeesAttention()).counts
        },
        enabled: Boolean(api),
        retry: false,
        refetchInterval: POLL_MS,
        staleTime: 15_000,
    })
    return data ?? {}
}

/** The items of one employee, most urgent first. */
export function useEmployeeAttention(api: ApiClient | null, employeeId: string) {
    const { data } = useQuery({
        queryKey: queryKeys.employeeAttention(employeeId),
        queryFn: async () => {
            if (!api) throw new Error('No API client')
            return (await api.getEmployeeAttention(employeeId)).items
        },
        enabled: Boolean(api && employeeId),
        retry: false,
        refetchInterval: POLL_MS,
        staleTime: 15_000,
    })
    return (data ?? []) as EmployeeAttentionItem[]
}

/** One employee's things (事项) with their history. */
export function useEmployeeLedger(api: ApiClient | null, employeeId: string) {
    const { data } = useQuery({
        queryKey: queryKeys.employeeLedger(employeeId),
        queryFn: async () => {
            if (!api) throw new Error('No API client')
            return await api.getEmployeeLedger(employeeId)
        },
        enabled: Boolean(api && employeeId),
        retry: false,
        refetchInterval: POLL_MS,
        staleTime: 15_000,
    })
    return (data ?? { things: [], loose: [] }) as EmployeeLedger
}

/** Every working employee's things: the global 事项 table. */
export function useGlobalLedger(api: ApiClient | null, enabled = true) {
    const { data, isLoading } = useQuery({
        queryKey: queryKeys.globalLedger,
        queryFn: async () => {
            if (!api) throw new Error('No API client')
            return await api.getGlobalLedger()
        },
        enabled: Boolean(api) && enabled,
        retry: false,
        refetchInterval: POLL_MS,
        staleTime: 15_000,
    })
    return { ledger: (data ?? { things: [], loose: [] }) as GlobalLedger, isLoading }
}

/**
 * Open a report, read all, dismiss an ask, mark a thing done: each refreshes the ledgers and the counts.
 * employeeId '' = the global table, where the actions name their own employee.
 */
export function useEmployeeAttentionActions(api: ApiClient | null, employeeId: string) {
    const queryClient = useQueryClient()
    // Everything under 'employees' that counts or lists attention: the counts, the ledgers, the item lists.
    const refresh = () => queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[0] === 'employees' && ['attention', 'ledger', '__attention', '__ledger'].some((key) => query.queryKey.includes(key)),
    })
    // The item leaves the list at once; the refetch confirms it.
    const drop = (match: (item: EmployeeAttentionItem) => boolean) => {
        if (employeeId) queryClient.setQueryData<EmployeeAttentionItem[]>(queryKeys.employeeAttention(employeeId), (items) => items?.filter((item) => !match(item)))
    }
    const read = useMutation({
        mutationFn: async (reportId: string) => {
            if (!api) throw new Error('No API client')
            return await api.markReportRead(reportId)
        },
        onMutate: (reportId) => drop((item) => item.kind === 'unread' && item.reportId === reportId),
        onSettled: refresh,
    })
    const readAll = useMutation({
        mutationFn: async (target?: string) => {
            if (!api) throw new Error('No API client')
            return await api.markEmployeeReportsRead(target ?? employeeId)
        },
        onMutate: () => drop((item) => item.kind === 'unread'),
        onSettled: refresh,
    })
    const dismiss = useMutation({
        mutationFn: async (input: string | { employeeId: string; messageId: string }) => {
            if (!api) throw new Error('No API client')
            const target = typeof input === 'string' ? { employeeId, messageId: input } : input
            return await api.dismissEmployeeAsk(target.employeeId, target.messageId)
        },
        onMutate: (input) => drop((item) => item.messageId === (typeof input === 'string' ? input : input.messageId)),
        onSettled: refresh,
    })
    const setStatus = useMutation({
        mutationFn: async (input: { thingId: string; status: 'open' | 'done' }) => {
            if (!api) throw new Error('No API client')
            return await api.updateEmployeeItem(input.thingId, { status: input.status })
        },
        onSettled: refresh,
    })
    return { read, readAll, dismiss, setStatus }
}

export function attentionTotal(counts: EmployeeAttentionCounts | undefined): number {
    return counts ? counts.decide + counts.unread + counts.unclosed : 0
}
