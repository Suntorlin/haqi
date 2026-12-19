import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { ApiClient } from '@/api/client'
import type { EmployeeInput, EmployeePatch, EmployeesResponse } from '@/types/api'
import { queryKeys } from '@/lib/query-keys'

function requireApi(api: ApiClient | null): ApiClient {
    if (!api) throw new Error('No API client')
    return api
}

/** Create, edit, delete, wake and the memory actions of a digital employee. Each refreshes the list and the detail. */
export function useEmployeeActions(api: ApiClient | null) {
    const queryClient = useQueryClient()
    const invalidate = () => queryClient.invalidateQueries({ queryKey: queryKeys.employees })

    const create = useMutation({
        mutationFn: async (input: EmployeeInput) => (await requireApi(api).createEmployee(input)).employee,
        onSuccess: invalidate,
    })

    const update = useMutation({
        mutationFn: async (args: { id: string; patch: EmployeePatch }) => (await requireApi(api).updateEmployee(args.id, args.patch)).employee,
        onSuccess: invalidate,
    })

    const remove = useMutation({
        mutationFn: async (id: string) => {
            await requireApi(api).deleteEmployee(id)
        },
        onSuccess: (_data, id) => {
            queryClient.removeQueries({ queryKey: queryKeys.employee(id) })
            return invalidate()
        },
    })

    // The list shows the new order at once; a failed save puts the old order back.
    const reorder = useMutation({
        mutationFn: async (ids: string[]) => await requireApi(api).reorderEmployees(ids),
        onMutate: async (ids: string[]) => {
            await queryClient.cancelQueries({ queryKey: queryKeys.employees, exact: true })
            const previous = queryClient.getQueryData<EmployeesResponse>(queryKeys.employees)
            if (previous) {
                const position = new Map(ids.map((id, index) => [id, index]))
                const employees = [...previous.employees].sort((a, b) => (position.get(a.id) ?? Infinity) - (position.get(b.id) ?? Infinity))
                queryClient.setQueryData<EmployeesResponse>(queryKeys.employees, { ...previous, employees })
            }
            return { previous }
        },
        onError: (_error, _ids, context) => {
            if (context?.previous) queryClient.setQueryData(queryKeys.employees, context.previous)
        },
        onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.employees, exact: true }),
    })

    const wake = useMutation({
        mutationFn: async (args: { id: string; text?: string }) => await requireApi(api).wakeEmployee(args.id, args.text),
        onSettled: invalidate,
    })

    const spawnClone = useMutation({
        mutationFn: async ({ id, text, ...settings }: { id: string; text: string; model?: string; thinkEffort?: string; serviceTier?: string; yolo?: boolean; claudeAccountId?: string }) =>
            await requireApi(api).spawnEmployeeClone(id, text, settings),
        onSettled: invalidate,
    })

    const generateMemory = useMutation({
        mutationFn: async (id: string) => await requireApi(api).generateEmployeeMemory(id),
        onSettled: invalidate,
    })

    const syncMemory = useMutation({
        mutationFn: async (id: string) => await requireApi(api).syncEmployeeMemory(id),
        onSettled: invalidate,
    })

    const maintain = useMutation({
        mutationFn: async (id: string) => await requireApi(api).maintainEmployee(id),
        onSettled: invalidate,
    })

    const generateReview = useMutation({
        mutationFn: async (id: string) => (await requireApi(api).generateEmployeeReview(id)).review,
        onSettled: invalidate,
    })

    const scoreReview = useMutation({
        mutationFn: async (args: { id: string; reviewId: string; score: number; comment?: string }) =>
            (await requireApi(api).scoreEmployeeReview(args.id, args.reviewId, { score: args.score, comment: args.comment })).review,
        onSettled: invalidate,
    })

    return { create, update, remove, reorder, wake, spawnClone, generateMemory, syncMemory, maintain, generateReview, scoreReview }
}
