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
import { converse, FRESH_MS, keyFor, normalizeSpeech, type Exchange, type Topic, type Scope, type Turn } from './dialogue'
import { readWork } from './haqi'
import { H01, H01Icon, type H01Mode } from './H01'

type Props = { api: ApiClient | null; scope: Scope; compact?: boolean; title?: string }
type Stage = 'idle' | 'starting' | 'listening' | 'transcribing' | 'checking' | 'chatting' | 'speaking'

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
                        <span className="h-6 w-6"><H01Icon /></span>
                        {props.scope.kind === 'overview' ? t('companion.name') : label}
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

type VoicePort = Pick<ApiClient, 'getTasks' | 'getSessions' | 'getTask' | 'getSession' | 'transcribeAudio' | 'getDictationStatus' | 'askCompanion'>
export function VoiceRoom({ api, scope, title, close, standalone }: {
    api: VoicePort; scope: Scope; title?: string; close: () => void; standalone?: boolean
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
    const [voicing, setVoicing] = useState(false)
    const [level, setLevel] = useState(0)
    const active = useRef<AbortController | null>(null)
    const finish = useRef<(() => void) | null>(null)
    const memory = useRef<Topic | null>(null)
    const exchanges = useRef<Exchange[]>([])
    const lastChat = useRef(0)
    const continuous = useRef(false)
    const sound = useRef(true)

    function stop() {
        active.current?.abort()
        active.current = null
        finish.current = null
        setLevel(0)
        setVoicing(false)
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
            exchanges.current = []
            setIssue(t('companion.failed'))
        }
        window.addEventListener('offline', offline)
        return () => {
            document.removeEventListener('visibilitychange', hidden)
            window.removeEventListener('pagehide', stop)
            window.removeEventListener('offline', offline)
            active.current?.abort()
            memory.current = null
            exchanges.current = []
        }
    }, [api, t])

    useEffect(() => {
        if (turn?.chat) {
            const clear = setTimeout(() => {
                exchanges.current = []
                setTurn(undefined)
            }, 300_000)
            return () => clearTimeout(clear)
        }
        if (turn?.checked === undefined) return
        const timer = setTimeout(() => {
            setTurn(undefined)
            memory.current = null
            exchanges.current = []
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
        let waitingForModel = false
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
                const { turn: reply, topic } = await converse(scope, memory.current, question, s => readWork(api, s),
                    signal, Date.now, async (q, requestSignal) => {
                        waitingForModel = true
                        setStage('chatting')
                        timed(22000)
                        if (Date.now() - lastChat.current > 300_000) exchanges.current = []
                        const audio = !sound.current ? 'muted' : typed === undefined ? 'voice' : 'text'
                        const result = await api.askCompanion(q, exchanges.current, requestSignal, audio)
                        return result.text
                    })
                signal.throwIfAborted()
                memory.current = topic
                if (!reply) return
                result = reply
                waitingForModel = false
                if (reply.chat) {
                    exchanges.current = [...exchanges.current, { question, reply: reply.answer.text }].slice(-4)
                    lastChat.current = Date.now()
                } else {
                    exchanges.current = []
                }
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
                await speak(result.answer.text, signal, () => setVoicing(true))
                again = !replay && continuous.current && Boolean(result.checked || result.chat) && !document.hidden
            }
        } catch (error) {
            if (!signal.aborted) setIssue(t('companion.' + (error instanceof AudioError ? error.issue : waitingForModel ? 'noModel' : 'failed')))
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
    const mode: H01Mode = listening ? 'listening' : speaking && voicing ? 'speaking'
        : busy ? 'thinking' : issue ? 'unavailable' : 'idle'
    const subject = turn?.chat || stage === 'chatting' ? t('companion.model') :
        turn?.subject || title || t('companion.' + scope.kind)
    const currentScope = memory.current?.scope.kind ?? scope.kind
    const prompts = turn?.chat ? ['展开讲讲', '说简单点', '哪些会话在工作'] : turn?.answer.focus === 'clarify'
        ? [currentScope === 'task' ? '验收结果' : currentScope === 'overview' ? '哪些会话在工作' : '整个会话进度', '要我处理什么']
        : turn ? ['为什么？', '不是这个', '要我做什么？'] : ['现在怎么样？', '要我做什么？']
    if (scope.kind === 'overview') {
        if (currentScope !== 'overview') prompts.push('回到会话列表')
        if (currentScope === 'overview' || currentScope === 'task') prompts.push('任务列表')
    }
    const question = turn?.question || transcript

    const Title = standalone ? 'h1' : DialogTitle
    const Description = standalone ? 'p' : DialogDescription
    const content = (
        <>
            <div className="flex items-center justify-between gap-2">
                <Title className="min-w-0 truncate text-headline">{t('companion.name')} · {subject}</Title>
                <IconButton label={t('companion.close')} onClick={close}><CloseIcon className="h-5 w-5" /></IconButton>
            </div>
            <Description className="sr-only">{t('companion.privacy')}</Description>
            <div className="flex shrink-0 grow flex-col items-center justify-center gap-1">
                <H01 mode={mode} level={level} large={standalone} />
                <div role="status" className="text-footnote text-[var(--social-fg-muted)]">
                    {t(speaking && !voicing ? 'companion.preparing' :
                        !busy && !readAloud ? 'companion.muted' : 'companion.' + stage)}
                </div>
                {standalone && !turn && !issue && !busy ? (
                    <span className="text-caption text-[var(--social-fg-muted)]">{t('companion.face.tip')}</span>
                ) : null}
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
                <Button className="flex-1" variant="default"
                    onClick={() => listening ? finish.current?.() : busy && !speaking ? stop() : void run()}>
                    {listening || (busy && !speaking) ? <StopSquareIcon className="h-5 w-5" /> : <MicIcon className="h-5 w-5" />}
                    {t(listening ? 'companion.finish' : speaking ? 'companion.interrupt' : busy ? 'companion.cancel' : 'companion.start')}
                </Button>
                {listening ? <Button variant="ghost" onClick={stop}>{t('companion.cancel')}</Button> : null}
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-around gap-x-3 gap-y-1 text-footnote">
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
        </>
    )
    if (standalone) {
        return (
            <main className="flex h-full flex-col overflow-y-auto bg-[var(--social-canvas)] sm:p-6">
                <div className="mx-auto flex w-full max-w-md shrink-0 flex-col gap-4 bg-[var(--social-surface)] px-5 pt-[max(16px,env(safe-area-inset-top))] pb-[max(20px,env(safe-area-inset-bottom))] max-sm:min-h-full sm:my-auto sm:rounded-container sm:shadow-[var(--shadow-card)]">
                    {content}
                </div>
            </main>
        )
    }
    return (
        <DialogContent className="flex max-h-[90dvh] max-w-md flex-col gap-3 overflow-y-auto p-5"
            onOpenAutoFocus={e => e.preventDefault()} onKeyDown={e => e.stopPropagation()}>
            {content}
        </DialogContent>
    )
}
