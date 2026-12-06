import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { BriefFullMarkdownContent } from '@/components/AssistantChat/BriefFullMarkdownContent'
import { BottomSheet, SheetOption } from '@/components/mobile/BottomSheet'
import { Spinner } from '@/components/Spinner'
import { Chip } from '@/components/ui/Chip'
import { EmptyState } from '@/components/ui/EmptyState'
import { FitText } from '@/components/ui/FitText'
import { useTranslation } from '@/lib/use-translation'
import type { ConversationTurn } from '@/types/api'

/** A report share link anywhere in a reply: .../share/r/<token>. */
const REPORT_TOKEN = /\/share\/r\/([A-Za-z0-9_-]{16,})/g

/** The report tokens of one turn, in the order the reply names them, without repeats. */
export function reportTokensOf(text: string | null | undefined): string[] {
    const found: string[] = []
    for (const match of (text ?? '').matchAll(REPORT_TOKEN)) {
        const token = match[1]!
        if (!found.includes(token)) found.push(token)
    }
    return found
}

/** The question as the reader wrote it: attached file paths (@/path lines) become a count. */
export function splitQuestion(text: string | null | undefined): { text: string; files: number } {
    const lines = (text ?? '').split('\n')
    const kept = lines.filter((line) => !/^@\S+$/.test(line.trim()))
    return { text: kept.join('\n').trim(), files: lines.length - kept.length }
}

function clock(ms: number, locale: string): string {
    return new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })
}

function duration(ms: number, t: (key: string, params?: Record<string, string | number>) => string): string {
    const seconds = Math.max(0, Math.round(ms / 1000))
    if (seconds < 60) return t('turnPages.seconds', { n: seconds })
    const minutes = Math.round(seconds / 60)
    if (minutes < 60) return t('turnPages.minutes', { n: minutes })
    return t('turnPages.hours', { n: Math.round(minutes / 6) / 10 })
}

function currentTheme(): 'dark' | 'light' {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'
}

/**
 * The report of a turn, shown by the same share page a reader outside the app sees (?embed=1 drops the
 * page ground and card). The page reports its height, so the turn scrolls as one page.
 */
function ReportFrame(props: { token: string }) {
    const frameRef = useRef<HTMLIFrameElement>(null)
    const [height, setHeight] = useState(640)
    const src = useMemo(() => `/share/r/${encodeURIComponent(props.token)}?embed=1&theme=${currentTheme()}`, [props.token])

    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            if (event.source !== frameRef.current?.contentWindow) return
            const data = event.data as { type?: string; h?: number } | null
            if (data?.type === 'haqi-report-height' && typeof data.h === 'number' && data.h > 0) {
                setHeight(Math.ceil(data.h))
            }
        }
        window.addEventListener('message', onMessage)
        return () => window.removeEventListener('message', onMessage)
    }, [])

    return (
        <iframe
            ref={frameRef}
            src={src}
            title="report"
            loading="lazy"
            className="block w-full border-0 bg-transparent"
            style={{ height }}
        />
    )
}

function TurnPage(props: { turn: ConversationTurn; position: number; total: number }) {
    const { t, locale } = useTranslation()
    const { turn } = props
    const tokens = useMemo(() => reportTokensOf(turn.assistantPreview), [turn.assistantPreview])
    // The last link a reply names is the report it delivers; earlier ones are usually links it quotes back.
    const [picked, setPicked] = useState(Math.max(0, tokens.length - 1))
    useEffect(() => setPicked(Math.max(0, tokens.length - 1)), [tokens.length])
    const running = turn.status === 'open'
    const token = tokens[picked]
    const question = useMemo(() => splitQuestion(turn.userPreview), [turn.userPreview])

    return (
        <div className="mx-auto w-full max-w-content">
            <div className="px-4 pt-4">
                <div className="text-caption text-[var(--social-fg-muted)]">
                    {t('turnPages.questionMeta', { n: props.position, total: props.total, time: clock(turn.createdAt, locale) })}
                </div>
                <div className="mt-1 whitespace-pre-wrap break-words text-headline text-[var(--social-fg)]">
                    {question.text || t('turnPages.noQuestion')}
                </div>
                {question.files > 0 ? (
                    <div className="mt-1 text-caption text-[var(--social-fg-muted)]">{t('turnPages.files', { n: question.files })}</div>
                ) : null}
                <div className="flex min-h-11 items-center gap-2 text-caption text-[var(--social-fg-muted)]">
                    {running ? (
                        <>
                            <Spinner size="xs" label={null} />
                            <span>{t('turnPages.running')}</span>
                        </>
                    ) : (
                        <span>{t('turnPages.doneMeta', { time: duration(turn.updatedAt - turn.createdAt, t), count: turn.messageCount })}</span>
                    )}
                </div>
                {tokens.length > 1 ? (
                    <div className="flex gap-2 overflow-x-auto pb-3">
                        {tokens.map((tok, index) => (
                            <Chip key={tok} selected={index === picked} onClick={() => setPicked(index)}>
                                {t('turnPages.report', { n: index + 1 })}
                            </Chip>
                        ))}
                    </div>
                ) : null}
            </div>
            {token ? (
                <ReportFrame key={token} token={token} />
            ) : turn.assistantPreview ? (
                <div className="px-4 pb-6">
                    <BriefFullMarkdownContent content={turn.assistantPreview} />
                </div>
            ) : running ? null : (
                <div className="px-4 pb-6 text-footnote text-[var(--social-fg-muted)]">{t('turnPages.noReply')}</div>
            )}
        </div>
    )
}

/**
 * "一问一页": one page per turn, the question on top and the turn's report under it. Swipe sideways
 * between turns; the turn list (header button) jumps to any of them.
 */
export function TurnPages(props: {
    turns: ConversationTurn[]
    isLoading: boolean
    hasMore: boolean
    isLoadingMore: boolean
    onLoadMoreTurns: () => Promise<void> | void
    listOpen: boolean
    onListOpenChange: (open: boolean) => void
    /** A block or a decision the reader picks in a report, as text for the composer. */
    onQuote: (text: string) => void
}) {
    const { t, locale } = useTranslation()
    const { turns } = props
    const pagerRef = useRef<HTMLDivElement>(null)
    const [current, setCurrent] = useState(Math.max(0, turns.length - 1))
    const [onlyReports, setOnlyReports] = useState(false)
    const lastCountRef = useRef(turns.length)

    const goTo = useCallback((index: number, smooth: boolean) => {
        const pager = pagerRef.current
        if (!pager) return
        const next = Math.max(0, Math.min(turns.length - 1, index))
        setCurrent(next)
        pager.scrollTo({ left: next * pager.clientWidth, behavior: smooth ? 'smooth' : 'auto' })
    }, [turns.length])

    // Open on the newest turn; follow a new turn when the reader is on the newest one.
    useEffect(() => {
        const previous = lastCountRef.current
        lastCountRef.current = turns.length
        if (turns.length === 0) return
        if (previous === 0 || current >= previous - 1) goTo(turns.length - 1, previous !== 0)
        else if (turns.length > previous && turns[0] && previous > 0) {
            // Older turns were loaded in front: keep the same turn on screen.
            goTo(current + (turns.length - previous), false)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [turns.length])

    const onScroll = useCallback(() => {
        const pager = pagerRef.current
        if (!pager || pager.clientWidth === 0) return
        const index = Math.round(pager.scrollLeft / pager.clientWidth)
        if (index !== current) setCurrent(index)
        if (index === 0 && props.hasMore && !props.isLoadingMore) void props.onLoadMoreTurns()
    }, [current, props])

    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            const data = event.data as { type?: string; text?: string } | null
            if (data?.type === 'haqi-report-quote' && typeof data.text === 'string' && data.text.trim()) {
                props.onQuote(data.text.trim())
            }
        }
        window.addEventListener('message', onMessage)
        return () => window.removeEventListener('message', onMessage)
    }, [props])

    if (props.isLoading && turns.length === 0) {
        return <div className="flex flex-1 items-center justify-center"><Spinner size="md" label={null} /></div>
    }
    if (turns.length === 0) {
        return <EmptyState variant="page" title={t('turnPages.empty')} />
    }

    const listed = turns
        .map((turn, index) => ({ turn, index }))
        .filter(({ turn }) => !onlyReports || reportTokensOf(turn.assistantPreview).length > 0)
        .reverse()
    const reportCount = turns.filter((turn) => reportTokensOf(turn.assistantPreview).length > 0).length

    return (
        <>
            <div
                ref={pagerRef}
                onScroll={onScroll}
                className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden"
            >
                {turns.map((turn, index) => (
                    <section
                        key={turn.id}
                        aria-label={t('turnPages.pageLabel', { n: index + 1 })}
                        className="h-full w-full shrink-0 snap-center snap-always overflow-y-auto overscroll-contain"
                    >
                        {Math.abs(index - current) <= 1 ? (
                            <TurnPage turn={turn} position={index + 1} total={turns.length} />
                        ) : null}
                    </section>
                ))}
            </div>

            <BottomSheet open={props.listOpen} onOpenChange={props.onListOpenChange} title={t('turnPages.list')}>
                <div className="px-5 pb-2 text-caption text-[var(--social-fg-muted)]">
                    {t('turnPages.summary', { turns: turns.length, reports: reportCount })}
                </div>
                <div className="flex gap-2 overflow-x-auto px-4 pb-3">
                    <Chip selected={!onlyReports} onClick={() => setOnlyReports(false)}>{t('turnPages.filter.all')}</Chip>
                    <Chip selected={onlyReports} onClick={() => setOnlyReports(true)}>{t('turnPages.filter.reports')}</Chip>
                </div>
                <div className="px-4 pb-4">
                    <div className="overflow-hidden rounded-2xl border border-[var(--social-border)]">
                        {listed.map(({ turn, index }) => (
                            <SheetOption
                                key={turn.id}
                                selected={index === current}
                                label={<FitText kind="title" lines={2} text={splitQuestion(turn.userPreview).text || t('turnPages.noQuestion')} />}
                                description={[
                                    t('turnPages.position', { n: index + 1 }),
                                    clock(turn.createdAt, locale),
                                    turn.status === 'open' ? t('turnPages.running') : reportTokensOf(turn.assistantPreview).length > 0 ? t('turnPages.hasReport') : t('turnPages.replyOnly')
                                ].join(' · ')}
                                onSelect={() => {
                                    props.onListOpenChange(false)
                                    goTo(index, false)
                                }}
                            />
                        ))}
                    </div>
                </div>
            </BottomSheet>
        </>
    )
}
