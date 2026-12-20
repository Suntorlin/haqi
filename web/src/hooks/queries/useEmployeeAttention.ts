import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ApiClient } from '@/api/client'
import type { EmployeeAttentionCounts, EmployeeAttentionItem } from '@/types/api'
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

/** Open a report, read all, dismiss an ask: each refreshes the item list and the counts. */
export function useEmployeeAttentionActions(api: ApiClient | null, employeeId: string) {
    const queryClient = useQueryClient()
    const refresh = () => Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.employeeAttention(employeeId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.employeesAttention }),
    ])
    // The item leaves the list at once; the refetch confirms it.
    const drop = (match: (item: EmployeeAttentionItem) => boolean) => {
        queryClient.setQueryData<EmployeeAttentionItem[]>(queryKeys.employeeAttention(employeeId), (items) => items?.filter((item) => !match(item)))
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
        mutationFn: async () => {
            if (!api) throw new Error('No API client')
            return await api.markEmployeeReportsRead(employeeId)
        },
        onMutate: () => drop((item) => item.kind === 'unread'),
        onSettled: refresh,
    })
    const dismiss = useMutation({
        mutationFn: async (messageId: string) => {
            if (!api) throw new Error('No API client')
            return await api.dismissEmployeeAsk(employeeId, messageId)
        },
        onMutate: (messageId) => drop((item) => item.messageId === messageId),
        onSettled: refresh,
    })
    return { read, readAll, dismiss }
}

export function attentionTotal(counts: EmployeeAttentionCounts | undefined): number {
    return counts ? counts.decide + counts.unread + counts.unclosed : 0
}
