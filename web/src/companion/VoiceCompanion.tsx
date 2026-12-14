import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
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
import { keyFor, type Scope, type Turn } from './dialogue'
import { CompanionSession, type VoicePort } from './session'
import { H01, H01Icon } from './H01'

type Props = { api: ApiClient | null; scope: Scope; compact?: boolean; title?: string }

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

export function VoiceRoom({ api, scope, title, close, standalone }: {
    api: VoicePort; scope: Scope; title?: string; close: () => void; standalone?: boolean
}) {
    const { t } = useTranslation()
    const room = useMemo(() => new CompanionSession(api, scope), [api, keyFor(scope)])
    const { stage, mode, turn, transcript, issue, loop, barge, armed, readAloud, voicing, level } =
        useSyncExternalStore(room.subscribe, room.snapshot)
    const [draft, setDraft] = useState('')
    const [expanded, setExpanded] = useState(false)
    const stop = room.interrupt
    const run = (typed?: string, replay?: Turn) => room.run(typed, replay)

    useEffect(() => {
        setDraft('')
        window.speechSynthesis?.getVoices()
        const hide = () => room.reset()
        const hidden = () => { if (document.hidden) hide() }
        const offline = () => room.reset(true)
        document.addEventListener('visibilitychange', hidden)
        window.addEventListener('pagehide', hide)
        window.addEventListener('offline', offline)
        return () => {
            document.removeEventListener('visibilitychange', hidden)
            window.removeEventListener('pagehide', hide)
            window.removeEventListener('offline', offline)
            room.reset()
        }
    }, [room])
    useEffect(() => { setExpanded(Boolean(turn?.answer.expand)) }, [turn])

    const listening = stage === 'listening'
    const speaking = stage === 'speaking'
    const busy = stage !== 'idle'
    const receipt = turn?.receipt
    const proposing = Boolean(receipt?.confirmation)
    const subject = turn?.chat || stage === 'chatting' ? t('companion.model') :
        turn?.subject || title || t('companion.' + scope.kind)
    const currentScope = room.scope.kind
    const prompts = receipt ? ['依据呢？', '数字员工', '定时任务', '你能做什么？'] : !turn && scope.kind === 'overview' ? ['现在怎么样？', '要我做什么？', '数字员工', '定时任务', '你能做什么？']
        : turn?.chat ? ['展开讲讲', '说简单点', '哪些会话在工作'] : turn?.answer.focus === 'clarify'
        ? [currentScope === 'task' ? '验收结果' : currentScope === 'overview' ? '哪些会话在工作' : '整个会话进度', '要我处理什么']
        : turn ? ['为什么？', '不是这个', '要我做什么？'] : ['现在怎么样？', '要我做什么？']
    if (scope.kind === 'overview' && !receipt) {
        if (currentScope !== 'overview') prompts.push('回到会话列表')
        if (currentScope === 'overview' || currentScope === 'task') prompts.push('任务列表')
    }
    const question = turn?.question || transcript

    const Title = standalone ? 'h1' : DialogTitle
    const Description = standalone ? 'p' : DialogDescription
    const evidence = turn?.answer.evidence ?? []
    const content = (
        <>
            <div className="flex items-center justify-between gap-2">
                <Title className="min-w-0 truncate text-headline">{t('companion.name')} · {subject}</Title>
                <IconButton label={t('companion.close')} onClick={close}><CloseIcon className="h-5 w-5" /></IconButton>
            </div>
            <Description className="sr-only">{t('companion.privacy')}</Description>
            <div className="flex shrink-0 grow flex-col items-center justify-center gap-1">
                <H01 mode={mode} level={level} large={standalone && !receipt} compact={Boolean(receipt && expanded)} />
                <div role="status" className="text-footnote text-[var(--social-fg-muted)]">
                    {t(armed ? 'companion.armed' : speaking && !voicing ? 'companion.preparing' :
                        !busy && turn?.chat ? 'companion.modelOnly' : !busy && receipt?.outcome === 'verified' ? 'companion.source.checked' :
                        !busy && receipt ? 'companion.source.' + receipt.via : !busy && turn?.checked ? 'companion.source.work' :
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
            {issue ? <StatusText tone="caution" className="text-footnote">{t('companion.' + issue)}</StatusText> : null}
            {receipt ? <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-x-2 text-footnote text-[var(--social-fg-muted)]">
                    <span data-outcome={receipt.outcome}>{t(receipt.source === 'Mate' && receipt.outcome === 'read' ? 'companion.mateRead' : 'companion.outcome.' + receipt.outcome)} · {new Date(receipt.at).toLocaleTimeString()}</span>
                    {evidence.length > 0 && !proposing ? <Button variant="ghost" size="sm" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
                        {t(expanded ? 'companion.hide' : 'companion.show')}
                    </Button> : null}
                </div>
                {evidence.length && (expanded || proposing) ? (
                    <ol className={'space-y-2 rounded-tile bg-[var(--social-muted)] p-3' + (proposing ? '' : ' max-h-48 overflow-y-auto')}>
                        {evidence.map((row, i) => <li key={row.key} className={'break-words text-body' + (row.evidence.length < 22 && row.label.length < 18 ? ' flex flex-wrap justify-between gap-x-2' : '')}>
                            <div className="font-medium">{receipt.outcome === 'read' ? (i + 1) + '. ' : ''}{row.label}</div>
                            <div className="text-footnote text-[var(--social-fg-muted)]">{row.evidence}</div>
                        </li>)}
                    </ol>
                ) : null}
            </div> : null}
            {proposing ? (
                <div className="flex gap-2">
                    <Button variant="secondary" className="flex-1" onClick={() => void room.decide('cancel')}>{t('companion.decline')}</Button>
                    <Button className="flex-1" onClick={() => void room.decide('apply')}>{t('companion.apply')}</Button>
                </div>
            ) : <div className="flex shrink-0 gap-2">
                <Button className="flex-1" variant="default" disabled={stage === 'submitting'}
                    onClick={() => listening ? room.finishSpeaking() : busy && !speaking ? stop() : void run()}>
                    {listening || (busy && !speaking) ? <StopSquareIcon className="h-5 w-5" /> : <MicIcon className="h-5 w-5" />}
                    {t(stage === 'submitting' ? 'companion.submitting' : listening ? 'companion.finish' : speaking ? 'companion.interrupt' : busy ? 'companion.cancel' : 'companion.start')}
                </Button>
                {listening ? <Button variant="ghost" onClick={stop}>{t('companion.cancel')}</Button> : null}
            </div>}
            <div className="flex shrink-0 flex-wrap items-center justify-around gap-x-3 gap-y-1 text-footnote">
                <div className="flex items-center gap-2">{t('companion.speak')}
                    <Switch ariaLabel={t('companion.speak')} checked={readAloud} onCheckedChange={v => room.setSound(v)} />
                </div>
                <div className="flex items-center gap-2">{t('companion.loop')}
                    <Switch ariaLabel={t('companion.loop')} checked={loop} disabled={!readAloud}
                        onCheckedChange={v => room.setLoop(v)} />
                </div>
                {loop && !proposing ? <div className="flex items-center gap-2">{t('companion.barge')}
                    <Switch ariaLabel={t('companion.barge')} checked={barge} onCheckedChange={v => room.setBarge(v)} />
                </div> : null}
            </div>
            {!proposing ? <div className="flex flex-wrap justify-center gap-x-2 gap-y-3 py-1.5">
                {prompts.map(q => <Chip key={q} disabled={busy && !speaking} onClick={() => void run(q)}>{q}</Chip>)}
            </div> : null}
            <form className="flex items-center gap-2" onSubmit={e => {
                e.stopPropagation()
                e.preventDefault()
                if (!draft.trim() || stage === 'submitting') return
                void run(draft)
                setDraft('')
            }}>
                <TextField wrapperClassName="flex-1" variant="pill" value={draft} autoComplete="off" maxLength={200}
                    onChange={e => setDraft(e.target.value)} aria-label={t('companion.type')} placeholder={t('companion.type')} />
                <Button type="submit" disabled={!draft.trim() || stage === 'submitting'} variant="ghost">{t('companion.ask')}</Button>
            </form>
            <p className="text-caption text-[var(--social-fg-muted)]">{t(proposing ? 'companion.expiry' : barge ? 'companion.bargeTip' : loop ? 'companion.continuous' : 'companion.privacy')}</p>
            {!receipt && turn?.checked && turn.answer.evidence.length ? (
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
                <div className={'mx-auto flex w-full max-w-md shrink-0 flex-col bg-[var(--social-surface)] px-5 pt-[max(16px,env(safe-area-inset-top))] pb-[max(20px,env(safe-area-inset-bottom))] max-sm:min-h-full sm:my-auto sm:rounded-container sm:shadow-[var(--shadow-card)] ' + (receipt ? 'gap-3' : 'gap-4')}>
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
