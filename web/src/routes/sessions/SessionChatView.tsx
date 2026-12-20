import { Suspense, lazy, useCallback, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { LoadingState } from '@/components/LoadingState'
import { Button } from '@/components/ui/button'
import { useAppContext } from '@/lib/app-context'
import { queryKeys } from '@/lib/query-keys'
import { useToast } from '@/lib/toast-context'
import { useTranslation } from '@/lib/use-translation'
import { useAppGoBack } from '@/hooks/useAppGoBack'
import { useMessages } from '@/hooks/queries/useMessages'
import { useConversationTurns } from '@/hooks/queries/useConversationTurns'
import { useSession } from '@/hooks/queries/useSession'
import { useSlashCommands } from '@/hooks/queries/useSlashCommands'
import { useSkills } from '@/hooks/queries/useSkills'
import { useSendMessage } from '@/hooks/mutations/useSendMessage'
import { useChatViewMode } from '@/hooks/useChatViewMode'
import { fetchLatestMessages, seedMessageWindowFromSession } from '@/lib/message-window-store'
import { loadSessionChat } from '@/lib/route-preload'
import { useSessionsLayoutContext } from './sessionsLayoutContext'

const SessionChat = lazy(() => loadSessionChat().then((m) => ({ default: m.SessionChat })))

/**
 * The chat of one session: its messages, the composer and sending (an offline session resumes on send).
 * The session page shows it with its own header; the employee page embeds it under the employee's header
 * (embedded: no header, and a resume that comes back under a new id stays here instead of navigating).
 */
export function SessionChatView(props: {
    sessionId: string
    embedded?: boolean
    onSessionResolved?: (sessionId: string) => void
    /** Open on this turn: the chat shows turn by turn (not saved as the reader's view) until the reader picks a view. */
    focusTurn?: number
    /** No composer: an earlier session shown for reference. */
    readOnly?: boolean
}) {
    const sessionId = props.sessionId
    const { api } = useAppContext()
    const { t } = useTranslation()
    const goBack = useAppGoBack()
    const navigate = useNavigate()
    const queryClient = useQueryClient()
    const { addToast } = useToast()
    const sessionsLayout = useSessionsLayoutContext()
    const density = sessionsLayout?.density ?? 'comfortable'
    const {
        session,
        isFetching: sessionFetching,
        error: sessionError,
        notFound: sessionNotFound,
        refetch: refetchSession,
    } = useSession(api, sessionId)
    const { viewMode: savedViewMode, setViewMode: saveViewMode } = useChatViewMode()
    const [focusing, setFocusing] = useState(props.focusTurn !== undefined)
    const viewMode = focusing ? 'pages' : savedViewMode
    const setViewMode = useCallback((mode: typeof savedViewMode) => {
        setFocusing(false)
        saveViewMode(mode)
    }, [saveViewMode])
    const {
        messages,
        warning: messagesWarning,
        isLoading: messagesLoading,
        isLoadingMore: messagesLoadingMore,
        hasMore: messagesHasMore,
        newestSeq,
        loadMore: loadMoreMessages,
        refetch: refetchMessages,
        pendingCount,
        messagesVersion,
        flushPending,
        setAtBottom,
    } = useMessages(api, sessionId, { enabled: viewMode === 'normal' || viewMode === 'cli' })
    const {
        turns,
        warning: turnsWarning,
        isLoading: turnsLoading,
        isLoadingMore: turnsLoadingMore,
        hasMore: turnsHasMore,
        loadMore: loadMoreTurns,
        refetch: refetchTurns
    } = useConversationTurns(api, sessionId, { enabled: viewMode === 'brief' || viewMode === 'pages' })
    const {
        sendMessage,
        retryMessage,
        isSending,
    } = useSendMessage(api, sessionId, {
        resolveSessionId: async (currentSessionId) => {
            if (!api || !session || session.active) {
                return currentSessionId
            }
            try {
                return await api.resumeSession(currentSessionId)
            } catch (error) {
                const message = error instanceof Error ? error.message : t('session.resumeFailed')
                addToast({
                    title: t('session.resumeFailed'),
                    body: message,
                    sessionId: currentSessionId,
                    url: ''
                })
                throw error
            }
        },
        onSessionResolved: (resolvedSessionId) => {
            void (async () => {
                if (api) {
                    if (session && resolvedSessionId !== session.id) {
                        seedMessageWindowFromSession(session.id, resolvedSessionId)
                        queryClient.setQueryData(queryKeys.session(resolvedSessionId), {
                            session: { ...session, id: resolvedSessionId, active: true }
                        })
                    }
                    try {
                        await Promise.all([
                            queryClient.prefetchQuery({
                                queryKey: queryKeys.session(resolvedSessionId),
                                queryFn: () => api.getSession(resolvedSessionId),
                            }),
                            fetchLatestMessages(api, resolvedSessionId),
                        ])
                    } catch {
                    }
                }
                if (props.embedded) {
                    props.onSessionResolved?.(resolvedSessionId)
                    return
                }
                navigate({
                    to: '/sessions/$sessionId',
                    params: { sessionId: resolvedSessionId },
                    replace: true
                })
            })()
        },
        onBlocked: (reason) => {
            if (reason === 'no-api') {
                addToast({
                    title: t('send.blocked.title'),
                    body: t('send.blocked.noConnection'),
                    sessionId: sessionId ?? '',
                    url: ''
                })
            }
            // 'no-session' and 'pending' don't need toast - either invalid state or expected behavior
        }
    })

    // Get agent type from session metadata for slash commands
    const agentType = session?.metadata?.flavor ?? 'claude'
    const {
        getSuggestions: getSlashSuggestions,
    } = useSlashCommands(api, sessionId, agentType)
    const {
        getSuggestions: getSkillSuggestions,
    } = useSkills(api, sessionId)

    const getAutocompleteSuggestions = useCallback(async (query: string) => {
        if (query.startsWith('$')) {
            return await getSkillSuggestions(query)
        }
        return await getSlashSuggestions(query)
    }, [getSkillSuggestions, getSlashSuggestions])

    const refreshSelectedSession = useCallback(() => {
        void refetchSession()
        void refetchMessages()
        void refetchTurns()
    }, [refetchMessages, refetchSession, refetchTurns])

    if (!session) {
        if (sessionError && !sessionFetching) {
            return (
                <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center">
                    <div className="max-w-sm text-footnote text-[var(--social-fg-muted)]">
                        {sessionNotFound ? t('session.load.notFound') : t('session.load.failed')}
                    </div>
                    <div className="flex items-center gap-2">
                        {sessionNotFound ? null : (
                            <Button size="sm" onClick={() => void refetchSession()}>
                                {t('session.load.retry')}
                            </Button>
                        )}
                        <Button size="sm" variant="outline" onClick={() => navigate({ to: '/sessions' })}>
                            {t('session.load.back')}
                        </Button>
                    </div>
                </div>
            )
        }
        return (
            <div className="flex-1 flex items-center justify-center p-4">
                <LoadingState label={t('loading.session')} className="text-footnote" />
            </div>
        )
    }

    return (
        <Suspense fallback={null}>
            <SessionChat
                api={api}
                session={session}
                messages={messages}
                messagesWarning={messagesWarning}
                hasMoreMessages={messagesHasMore}
                isLoadingMessages={messagesLoading}
                isLoadingMoreMessages={messagesLoadingMore}
                turns={turns}
                focusTurn={focusing ? props.focusTurn : undefined}
                turnsWarning={turnsWarning}
                hasMoreTurns={turnsHasMore}
                isLoadingTurns={turnsLoading}
                isLoadingMoreTurns={turnsLoadingMore}
                isSending={isSending}
                pendingCount={pendingCount}
                newestMessageSeq={newestSeq}
                messagesVersion={messagesVersion}
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                onBack={goBack}
                onRefresh={refreshSelectedSession}
                onLoadMore={loadMoreMessages}
                onLoadMoreTurns={loadMoreTurns}
                onSend={sendMessage}
                onFlushPending={flushPending}
                onAtBottomChange={setAtBottom}
                onRetryMessage={retryMessage}
                autocompleteSuggestions={getAutocompleteSuggestions}
                onToggleSidebar={sessionsLayout?.toggleSidebarFromHeader}
                sidebarVisible={sessionsLayout?.showDesktopSidebar ?? false}
                density={density}
                hideHeader={props.embedded}
                readOnly={props.readOnly}
            />
        </Suspense>
    )
}
