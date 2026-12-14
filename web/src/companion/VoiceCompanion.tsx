import { useEffect, useRef, useState } from 'react'
import type { ApiClient } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Chip } from '@/components/ui/Chip'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { IconButton } from '@/components/ui/IconButton'
import { StatusText } from '@/components/ui/StatusText'
import { Switch } from '@/components/ui/Switch'
import { TextField } from '@/components/ui/TextField'
import { CloseIcon, MicIcon, MicWaveIcon, SpeakerIcon, StopSquareIcon } from '@/components/mobile/icons'
import { useTranslation } from '@/lib/use-translation'
import { AudioError, capture, HOTWORDS, speak } from './audio'
import { converse, FRESH_MS, keyFor, normalizeSpeech, type Topic, type Scope, type Turn } from './dialogue'
import { readWork } from './haqi'

type Props = { api: ApiClient | null; scope: Scope; compact?: boolean; title?: string }
type Stage = 'idle' | 'starting' | 'listening' | 'transcribing' | 'checking' | 'speaking'

export function VoiceCompanion(props: Props) {
    const { t } = useTranslation()
    const [open, setOpen] = useState(false)
    if (!props.api) return null
    const label = t('companion.open')
    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
                {props.scope.kind !== 'session' ? (
                    <Button variant="secondary" size="sm" aria-label={label}>
                        <MicWaveIcon className="h-5 w-5" />{props.scope.kind === 'overview' ? t('companion.name') : label}
                    </Button>
                ) : (
                    <IconButton label={label} size={props.compact ? 'sm' : 'default'}>
                        <MicWaveIcon className="h-6 w-6" />
                    </IconButton>
                )}
            </DialogTrigger>
            {open ? <VoiceRoom key={keyFor(props.scope)} api={props.api} scope={props.scope}
                title={props.title} close={() => setOpen(false)} /> : null}
        </Dialog>
    )
}

type VoicePort = Pick<ApiClient, 'getTasks' | 'getSessions' | 'getTask' | 'getSession' | 'transcribeAudio' | 'getDictationStatus'>
export function VoiceRoom({ api, scope, title, close }: {
    api: VoicePort; scope: Scope; title?: string; close: () => void
}) {
    const { t } = useTranslation()
    const [stage, setStage] = useState<Stage>('idle')
    const [turn, setTurn] = useState<Turn>()
    const [draft, setDraft] = useState('')
    const [transcript, setTranscript] = useState('')
    const [issue, setIssue] = useState('')
    const [expanded, setExpanded] = useState(false)
    const [loop, setLoop] = useState(false)
    const [readAloud, setReadAloud] = useState(true)
    const [level, setLevel] = useState(0)
    const active = useRef<AbortController | null>(null)
    const finish = useRef<(() => void) | null>(null)
    const memory = useRef<Topic | null>(null)
    const continuous = useRef(false)
    const sound = useRef(true)

    function stop() {
        active.current?.abort()
        active.current = null
        finish.current = null
        setLevel(0)
        setStage('idle')
        setTranscript('')
    }

    useEffect(() => {
        stop()
        setTurn(undefined)
        setDraft('')
        window.speechSynthesis?.getVoices()
        const hidden = () => { if (document.hidden) stop() }
        document.addEventListener('visibilitychange', hidden)
        window.addEventListener('pagehide', stop)
        const offline = () => {
            stop()
            setTurn(undefined)
            memory.current = null
            setIssue(t('companion.failed'))
        }
        window.addEventListener('offline', offline)
        return () => {
            document.removeEventListener('visibilitychange', hidden)
            window.removeEventListener('pagehide', stop)
            window.removeEventListener('offline', offline)
            active.current?.abort()
            memory.current = null
        }
    }, [api, t])

    useEffect(() => {
        if (turn?.checked === undefined) return
        const timer = setTimeout(() => {
            setTurn(undefined)
            memory.current = null
            if (!active.current) setIssue(t('companion.stale'))
        }, Math.max(0, turn.checked + FRESH_MS - Date.now()))
        return () => clearTimeout(timer)
    }, [turn, t])

    async function run(typed?: string, replay?: Turn) {
        stop()
        const controller = new AbortController()
        const { signal } = controller
        active.current = controller
        setIssue('')
        let deadline: number | undefined
        let again = false
        const timed = (ms: number) => {
            clearTimeout(deadline)
            deadline = window.setTimeout(() => {
                if (signal.aborted) return
                stop()
                setIssue(t('companion.timeout'))
            }, ms)
        }
        try {
            let result = replay
            if (!result) {
                let question = typed?.trim()
                if (!question) {
                    setStage('starting')
                    timed(15000)
                    if (!(await api.getDictationStatus()).available) throw new AudioError('unsupported')
                    signal.throwIfAborted()
                    const blob = await capture(signal, done => {
                        finish.current = done
                        setStage('listening')
                        timed(33000)
                    }, setLevel)
                    signal.throwIfAborted()
                    finish.current = null
                    setLevel(0)
                    setStage('transcribing')
                    timed(20000)
                    const data = await api.transcribeAudio(blob, { hotwords: HOTWORDS, signal })
                    signal.throwIfAborted()
                    question = normalizeSpeech(data.text)
                    if (!question) throw new AudioError('silent')
                }
                setTurn(undefined)
                setExpanded(false)
                setTranscript(question)
                setStage('checking')
                timed(10000)
                const { turn: reply, topic } = await converse(scope, memory.current, question, s => readWork(api, s), signal)
                signal.throwIfAborted()
                memory.current = topic
                if (!reply) return
                result = reply
                setExpanded(Boolean(reply.answer.expand))
                setTurn(result)
            }
            clearTimeout(deadline)
            if (result.checked !== undefined && Date.now() >= result.checked + FRESH_MS) {
                setTurn(undefined)
                setIssue(t('companion.stale'))
                return
            }
            if (replay || (typed === undefined && sound.current)) {
                setStage('speaking')
                await speak(result.answer.text, signal, () => setStage('speaking'))
                again = !replay && continuous.current && !!result.checked && !document.hidden
            }
        } catch (error) {
            if (!signal.aborted) setIssue(t('companion.' + (error instanceof AudioError ? error.issue : 'failed')))
        } finally {
            clearTimeout(deadline)
            if (!signal.aborted) {
                stop()
                if (again) void run()
            }
        }
    }

    const listening = stage === 'listening'
    const speaking = stage === 'speaking'
    const busy = stage !== 'idle'
    const subject = turn?.subject || title || t('companion.' + scope.kind)
    const currentScope = memory.current?.scope.kind ?? scope.kind
    const prompts = turn?.answer.focus === 'clarify'
        ? [currentScope === 'task' ? '验收结果' : currentScope === 'overview' ? '哪些会话在工作' : '整个会话进度', '要我处理什么']
        : turn ? ['为什么？', '不是这个', '要我做什么？'] : ['现在怎么样？', '要我做什么？']
    if (scope.kind === 'overview') {
        if (currentScope !== 'overview') prompts.push('回到会话列表')
        if (currentScope === 'overview' || currentScope === 'task') prompts.push('任务列表')
    }
    const question = turn?.question || transcript

    return (
        <DialogContent className="flex max-h-[90dvh] max-w-md flex-col gap-4 overflow-y-auto p-5"
            onOpenAutoFocus={e => e.preventDefault()} onKeyDown={e => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2">
                <DialogTitle className="min-w-0 truncate text-headline">{t('companion.name')} · {subject}</DialogTitle>
                <IconButton label={t('companion.close')} onClick={close}><CloseIcon className="h-5 w-5" /></IconButton>
            </div>
            <DialogDescription className="sr-only">{t('companion.privacy')}</DialogDescription>
            <div className="flex flex-col items-center gap-3">
                <div aria-hidden className="flex h-24 w-24 shrink-0 items-center justify-center gap-1 rounded-full bg-[var(--social-muted)]">
                    {[.3,.55,.85,1,.7,.45,.25].map((n, i) => (
                        <span key={i} className={'w-1 rounded-full bg-[var(--social-fg)] motion-safe:transition-[height] ' +
                            (speaking ? 'motion-safe:animate-pulse' : '')}
                            style={{ height: 6 + n * (listening ? 10 + 48 * level : speaking ? 42 : 20), animationDelay: i * 90 + 'ms' }} />
                    ))}
                </div>
                <div role="status" className="text-footnote text-[var(--social-fg-muted)]">{t('companion.' + stage)}</div>
            </div>
            {question ? <div className="break-words text-right text-body text-[var(--social-fg-muted)]">{question}</div> : null}
            {turn ? (
                <div className="flex items-start gap-2">
                    <p aria-live="polite" className="min-w-0 flex-1 break-words text-headline leading-7">{turn.answer.text}</p>
                    <IconButton label={speaking ? t('companion.stop') : t('companion.play')} disabled={busy && !speaking}
                        onClick={() => speaking ? stop() : void run(undefined, turn)}>
                        {speaking ? <StopSquareIcon className="h-5 w-5" /> : <SpeakerIcon className="h-5 w-5" />}
                    </IconButton>
                </div>
            ) : null}
            {issue ? <StatusText tone="caution" className="text-footnote">{issue}</StatusText> : null}
            <div className="flex shrink-0 gap-2">
                <Button className="flex-1" variant={busy ? 'default' : 'secondary'}
                    onClick={() => listening ? finish.current?.() : busy && !speaking ? stop() : void run()}>
                    {listening || (busy && !speaking) ? <StopSquareIcon className="h-5 w-5" /> : <MicIcon className="h-5 w-5" />}
                    {t(listening ? 'companion.finish' : speaking ? 'companion.interrupt' : busy ? 'companion.cancel' : 'companion.start')}
                </Button>
                {listening ? <Button variant="ghost" onClick={stop}>{t('companion.cancel')}</Button> : null}
            </div>
            <div className="flex items-center justify-around gap-3 text-footnote">
                <div className="flex items-center gap-2">{t('companion.speak')}
                    <Switch ariaLabel={t('companion.speak')} checked={readAloud} onCheckedChange={v => {
                        sound.current = v
                        setReadAloud(v)
                        if (!v) { continuous.current = false; setLoop(false); if (speaking) stop() }
                    }} />
                </div>
                <div className="flex items-center gap-2">{t('companion.loop')}
                    <Switch ariaLabel={t('companion.loop')} checked={loop} disabled={!readAloud}
                        onCheckedChange={v => { continuous.current = v; setLoop(v) }} />
                </div>
            </div>
            <div className="flex flex-wrap justify-center gap-x-2 gap-y-3 py-1.5">
                {prompts.map(q => <Chip key={q} disabled={busy && !speaking} onClick={() => void run(q)}>{q}</Chip>)}
            </div>
            <form className="flex items-center gap-2" onSubmit={e => {
                e.stopPropagation()
                e.preventDefault()
                if (!draft.trim()) return
                void run(draft)
                setDraft('')
            }}>
                <TextField wrapperClassName="flex-1" variant="pill" value={draft} autoComplete="off" maxLength={200}
                    onChange={e => setDraft(e.target.value)} aria-label={t('companion.type')} placeholder={t('companion.type')} />
                <Button type="submit" disabled={!draft.trim()} variant="ghost">{t('companion.ask')}</Button>
            </form>
            <p className="text-caption text-[var(--social-fg-muted)]">{t(loop ? 'companion.continuous' : 'companion.privacy')}</p>
            {turn?.checked && turn.answer.evidence.length ? (
                <div className="border-t border-[var(--social-divider)]">
                    <Button variant="ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                        {t(expanded ? 'companion.hide' : 'companion.show')} · {new Date(turn.checked).toLocaleTimeString()}
                    </Button>
                    {expanded ? <ol className="space-y-3">
                        {turn.answer.evidence.map((fact, i) => (
                            <li key={fact.key} className="break-words text-body">
                                {fact.target ? (
                                    <Button variant="ghost" className="h-auto min-h-11 w-full justify-start whitespace-normal px-0 text-left"
                                        disabled={busy && !speaking} onClick={() => void run('第' + (i + 1) + '项')}>
                                        {i + 1}. {fact.label}
                                    </Button>
                                ) : <span>{i + 1}. {fact.label}</span>}
                                <div className="text-footnote text-[var(--social-fg-muted)]">{fact.evidence}</div>
                            </li>
                        ))}
                    </ol> : null}
                </div>
            ) : null}
        </DialogContent>
    )
}
