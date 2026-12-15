import { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ApiClient } from '@/api/client'
import { Button } from '@/components/ui/button'
import { StatusText } from '@/components/ui/StatusText'
import { Switch } from '@/components/ui/Switch'
import { TextField } from '@/components/ui/TextField'
import { initializeTheme } from '@/hooks/useTheme'
import { I18nProvider } from '@/lib/i18n-context'
import { useTranslation } from '@/lib/use-translation'
import { VoiceRoom } from './VoiceCompanion'
import { previewBrain } from './cerebellum'
import '@/index.css'

const lab = /\/lab\/?$/.test(location.pathname)
const trialEntry = /\/share\/voice\/live\/?$/.test(location.pathname)
const params = new URLSearchParams(location.search)
const preconnect = trialEntry && params.get('connect') === 'early'
const realtime = trialEntry && params.get('mode') === 'realtime'
// 大脑房间：Gemini 当小脑，HAQI 的小哈会话当大脑。要用本人个人区的身份。
const brainMode = trialEntry && params.get('mode') === 'brain'
// A routing marker, NOT a login credential. The server authenticates each request
// independently and maps it to a restricted read port or a separate practice hub.
const marker = realtime ? 'voice-trial' : lab ? 'voice-lab' : 'voice-personal'
const headers = { authorization: 'Bearer ' + marker }
const scope = { kind: 'overview' } as const
const personal = () => location.assign('/share/voice')

async function speech(text: string, signal: AbortSignal) {
    const response = await fetch('/api/voice/speech', {
        method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ text }), redirect: 'error', signal
    })
    if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/')) throw new Error('Speech unavailable')
    return response.arrayBuffer()
}

type Info = { trial: boolean; practice: boolean; brain?: boolean }

async function openRoom(signal: AbortSignal): Promise<Response> {
    // On an isolated lab the invitation is a fragment, never a request path.
    // Exchange it for an HttpOnly cookie before opening the microphone UI.
    if (lab && location.hash.startsWith('#join=')) {
        const code = location.hash.slice(6)
        if (!/^[A-Za-z0-9_-]{43}$/.test(code)) return new Response(null, { status: 410 })
        const accepted = await fetch('/api/voice/invite', {
            method: 'POST', headers: { 'x-voice-invite': code }, credentials: 'same-origin',
            redirect: 'error', cache: 'no-store', signal
        })
        if (accepted.status !== 204) return new Response(null, { status: 410 })
        history.replaceState(null, '', location.pathname)
    }
    return fetch('/api/voice/room', { headers, cache: 'no-store', redirect: 'manual', signal })
}

function Preview() {
    const { t } = useTranslation()
    const [info, setInfo] = useState<Info>()
    const [problem, setProblem] = useState('')
    const [revision, setRevision] = useState(0)
    const [key, setKey] = useState('')
    const [cloud, setCloud] = useState(false)
    const [continuous, setContinuous] = useState(true)
    const [workspace, setWorkspace] = useState(false)
    const api = useMemo(() => new ApiClient(marker, {
        onUnauthorized: async () => { setProblem('unlock'); return null }
    }), [])
    useEffect(() => {
        const cancel = new AbortController()
        const timeout = setTimeout(() => { cancel.abort(); setProblem('notReady') }, 15000)
        void openRoom(cancel.signal)
            .then(async res => {
                if (cancel.signal.aborted) return
                if (res.status === 410) { setProblem(trialEntry ? 'trialExpired' : 'inviteExpired'); return }
                if (res.status === 401 || res.status === 403 || res.type === 'opaqueredirect') {
                    setProblem(res.headers.get('x-voice-practice') ? 'inviteRequired' : 'unlock')
                    return
                }
                if (!res.ok) throw Error()
                const result = await res.json() as Info
                if (trialEntry && (brainMode ? result.brain !== true : result.trial !== true)) { setProblem('trialExpired'); return }
                if (!cancel.signal.aborted) setInfo(result)
            }).catch(() => { if (!cancel.signal.aborted) setProblem('notReady') })
            .finally(() => clearTimeout(timeout))
        return () => { clearTimeout(timeout); cancel.abort() }
    }, [])
    if (problem || !info) return (
        <main className="flex h-full flex-col items-center justify-center gap-4 bg-[var(--social-surface)] px-5 text-center">
            <h1 className="text-title">{t('companion.name')}</h1>
            {problem ? <>
                <StatusText tone="caution">{t('companion.' + problem)}</StatusText>
                {problem === 'trialExpired' ? <Button onClick={personal}>{t('companion.backLocal')}</Button>
                    : <Button onClick={() => location.reload()}>{t('companion.retry')}</Button>}
            </> : <p>{t('loading')}</p>}
        </main>
    )
    if (brainMode) return (
        <VoiceRoom api={api} scope={scope} standalone close={() => location.replace('/share/voice')} preview={{
            lab: false, turnByTurn: false, options: { engine: 'brain', brain: previewBrain(), speech },
            settings: <p>{t('companion.brainConsent')}</p>
        }} />
    )
    if (realtime) return (
        <VoiceRoom api={api} scope={scope} standalone close={() => location.replace('/share/voice')} preview={{
            lab: false, turnByTurn: false, options: { engine: 'realtime', speech },
            settings: <p>{t('companion.realtimeConsent')}</p>
        }} />
    )
    if (trialEntry && !workspace) return (
        <VoiceRoom key={revision} api={api} scope={scope} standalone close={personal} preview={{
            lab: false, turnByTurn: false, options: { engine: 'trial', input: preconnect ? 'text' : 'audio', speech, onWorkspace: () => {
                // Preserve the same microphone and session. A reload must not
                // silently resume cloud audio after a private follow-up.
                setWorkspace(true)
                history.replaceState(null, '', '/share/voice')
            } },
            settings: <>
                <p>{t('companion.trialNote')}</p>
                <Button className="w-full" variant="secondary" onClick={personal}>{t('companion.backLocal')}</Button>
            </>
        }} />
    )
    const canUse = key.trim().length >= 20
    const live = cloud && canUse && continuous
    const muted = 'space-y-2 text-footnote text-[var(--social-fg-muted)]'
    const settings = <>
        <p className={muted}>{t(lab ? 'companion.labNote' : 'companion.personalNote')}</p>
        <div className="flex min-h-12 items-center justify-between gap-3">
            {t('companion.handsFree')}
            <Switch ariaLabel={t('companion.handsFree')} checked={continuous} onCheckedChange={value => {
                setContinuous(value)
                if (!value) setCloud(false)
            }} />
        </div>
        <p className={muted}>{t('companion.previewPrivacy')} {t('companion.localNote')}</p>
        {!lab && info.trial ? <Button className="w-full" variant="secondary"
            onClick={() => location.assign('/share/voice/live')}>{t('companion.openTrial')}</Button> : null}
        {!lab && info.brain ? <Button className="w-full" variant="secondary"
            onClick={() => location.assign('/share/voice/live?mode=brain')}>{t('companion.openBrain')}</Button> : null}
        {!lab && continuous ? <div className="space-y-3 rounded-tile bg-[var(--social-muted)] p-4">
            <div className="flex min-h-12 items-center justify-between gap-3">
                {t('companion.cloudSwitch')}
                <Switch ariaLabel={t('companion.cloudSwitch')} checked={live} disabled={!canUse} onCheckedChange={setCloud} />
            </div>
            <p className={muted}>{t('companion.cloudNote')}</p>
            <TextField type="password" autoComplete="off" spellCheck={false} maxLength={256}
                aria-label={t('companion.cloudKey')} placeholder={t('companion.cloudKey')}
                value={key} onChange={e => { setKey(e.target.value); setCloud(false) }} />
            <p className={muted}>{!canUse && t('companion.cloudMissing')} {t('companion.cloudKeyHint')}</p>
            {key ? <Button variant="ghost" onClick={() => { setKey(''); setCloud(false) }}>{t('companion.cloudForget')}</Button> : null}
        </div> : null}
        {info.practice ? <Button className="w-full" variant="secondary" onClick={() => {
            location.assign(lab ? '/share/voice' : '/share/voice/lab')
        }}>{t(lab ? 'companion.labClose' : 'companion.labOpen')}</Button> : null}
    </>
    return <VoiceRoom key={revision} api={api} scope={scope} standalone close={() => {
        setRevision(v => v + 1)
        setCloud(false)
        setKey('')
    }} preview={{
        lab, settings, turnByTurn: !continuous,
        options: live ? { engine: 'gemini', key: key.trim(), speech } : { engine: 'local', speech }
    }} />
}

async function mount() {
    initializeTheme()
    // A previously installed console can cache both HTML and GET /api/sessions.
    // Detach only its own root worker on this dedicated origin, preserving all
    // user data and cookies. An unregistered worker controls the current tab
    // until navigation. The next document won't have a matching registration.
    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
        const root = location.origin + '/'
        const registration = await navigator.serviceWorker.getRegistration(root).catch(() => undefined)
        if (registration?.scope === root && registration.active?.scriptURL === root + 'sw.js' &&
            await registration.unregister().catch(() => false)) {
            location.reload()
            return
        }
    }
    createRoot(document.getElementById('root')!).render(<I18nProvider><Preview /></I18nProvider>)
}

void mount()
