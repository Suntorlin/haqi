import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ApiClient } from '@/api/client'
import type { GalleryCandidate, GalleryEntryInput, GalleryItem, GalleryResponse } from '@/types/api'
import { queryKeys } from '@/lib/query-keys'

/** Every work in the gallery, on show or expired. */
export function useGallery(api: ApiClient | null) {
    const { data, isLoading, error } = useQuery({
        queryKey: queryKeys.gallery,
        queryFn: async () => {
            if (!api) throw new Error('No API client')
            return await api.getGallery()
        },
        enabled: Boolean(api)
    })
    return {
        items: (data?.items ?? []) as GalleryItem[],
        isLoading,
        error: error ? (error instanceof Error ? error.message : 'Failed to load the gallery') : null
    }
}

/** Recent reports that can go into the gallery; a pasted share link finds its report. */
export function useGalleryCandidates(api: ApiClient | null, query: string, enabled: boolean) {
    const { data, isLoading } = useQuery({
        queryKey: queryKeys.galleryCandidates(query.trim()),
        queryFn: async () => {
            if (!api) throw new Error('No API client')
            return await api.getGalleryCandidates(query)
        },
        enabled: Boolean(api) && enabled,
        placeholderData: (previous) => previous
    })
    return { candidates: (data?.candidates ?? []) as GalleryCandidate[], isLoading }
}

/** Add, change and remove gallery entries. A change shows on the wall at once and is undone if the hub refuses it. */
export function useGalleryActions(api: ApiClient | null) {
    const queryClient = useQueryClient()

    const patchItem = (reportId: string, change: (item: GalleryItem) => GalleryItem) => {
        queryClient.setQueryData<GalleryResponse>(queryKeys.gallery, (current) => current
            ? { items: current.items.map((item) => item.reportId === reportId ? change(item) : item) }
            : current)
    }

    const put = useMutation({
        mutationFn: async (args: { reportId: string; input: GalleryEntryInput }) => {
            if (!api) throw new Error('No API client')
            return await api.putGalleryEntry(args.reportId, args.input)
        },
        onMutate: async ({ reportId, input }) => {
            await queryClient.cancelQueries({ queryKey: queryKeys.gallery, exact: true })
            const previous = queryClient.getQueryData<GalleryResponse>(queryKeys.gallery)
            const now = Date.now()
            patchItem(reportId, (item) => ({
                ...item,
                starredAt: input.starred === undefined ? item.starredAt : input.starred ? (item.starredAt ?? now) : null,
                expiresAt: input.expiresInDays === undefined
                    ? item.expiresAt
                    : input.expiresInDays === null ? null : now + input.expiresInDays * 86_400_000
            }))
            return { previous }
        },
        onError: (_error, _args, context) => {
            if (context?.previous) queryClient.setQueryData(queryKeys.gallery, context.previous)
        },
        onSuccess: ({ item }) => {
            queryClient.setQueryData<GalleryResponse>(queryKeys.gallery, (current) => {
                // Not loaded yet: leave it to the next fetch instead of caching a one-work gallery.
                if (!current) return current
                const exists = current.items.some((entry) => entry.reportId === item.reportId)
                return { items: exists ? current.items.map((entry) => entry.reportId === item.reportId ? item : entry) : [item, ...current.items] }
            })
            void queryClient.invalidateQueries({ queryKey: ['gallery', 'candidates'] })
            void queryClient.invalidateQueries({ queryKey: ['gallery', 'token'] })
        }
    })

    const remove = useMutation({
        mutationFn: async (reportId: string) => {
            if (!api) throw new Error('No API client')
            await api.removeGalleryEntry(reportId)
            return reportId
        },
        onSuccess: (reportId) => {
            queryClient.setQueryData<GalleryResponse>(queryKeys.gallery, (current) => current
                ? { items: current.items.filter((item) => item.reportId !== reportId) }
                : current)
            void queryClient.invalidateQueries({ queryKey: ['gallery', 'candidates'] })
            void queryClient.invalidateQueries({ queryKey: ['gallery', 'token'] })
        }
    })

    return { put, remove }
}

/** Whether the report behind a share token is on the wall. */
export function useGalleryToken(api: ApiClient | null, token: string | null) {
    const { data } = useQuery({
        queryKey: queryKeys.galleryToken(token ?? ''),
        queryFn: async () => {
            if (!api || !token) throw new Error('No API client or token')
            return await api.getGalleryByToken(token)
        },
        enabled: Boolean(api && token),
        retry: false,
        staleTime: 60_000
    })
    return data ?? null
}
