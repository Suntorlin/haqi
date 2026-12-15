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
import '@/index.css'

const lab = location.pathname === '/companion/lab'
// A routing marker, NOT a login credential. The server authenticates each request
// independently and maps it to a restricted read port or a separate practice hub.
const marker = lab ? 'voice-lab' : 'voice-personal'
const headers = { authorization: 'Bearer ' + marker }
const scope = { kind: 'overview' } as const

async function speech(text: string, signal: AbortSignal) {
    const response = await fetch('/api/voice/speech', {
        method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ text }), redirect: 'error', signal
    })
    if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/')) throw new Error('Speech unavailable')
    return response.arrayBuffer()
}

type Info = { managed: boolean; practice: boolean }
function Preview() {
    const { t } = useTranslation()
    const [info, setInfo] = useState<Info>()
    const [problem, setProblem] = useState('')
    const [revision, setRevision] = useState(0)
    const [key, setKey] = useState('')
    const [cloud, setCloud] = useState(false)
    const [continuous, setContinuous] = useState(true)
    const api = useMemo(() => new ApiClient(marker, {
        onUnauthorized: async () => { setProblem('unlock'); return null }
    }), [])
    useEffect(() => {
        const cancel = new AbortController()
        void fetch('/api/voice/room', { headers, cache: 'no-store', redirect: 'manual',
            signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(12000)]) })
            .then(async res => {
                if (res.status === 401 || res.status === 403 || res.type === 'opaqueredirect') {
                    setProblem('unlock')
                    return
                }
                if (!res.ok) throw Error()
                const result = await res.json() as Info
                if (!cancel.signal.aborted) setInfo(result)
            }).catch(() => { if (!cancel.signal.aborted) setProblem('notReady') })
        return () => cancel.abort()
    }, [])
    if (problem || !info) return (
        <main className="flex h-full flex-col items-center justify-center gap-4 bg-[var(--social-surface)] px-5 text-center">
            <h1 className="text-title">{t('companion.name')}</h1>
            {problem ? <>
                <StatusText tone="caution">{t('companion.' + problem)}</StatusText>
                <Button onClick={() => location.reload()}>{t('companion.retry')}</Button>
            </> : <p>{t('loading')}</p>}
        </main>
    )
    const canUse = info.managed || key.trim().length >= 20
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
        {!lab && continuous ? <div className="space-y-3 rounded-tile bg-[var(--social-muted)] p-4">
            <div className="flex min-h-12 items-center justify-between gap-3">
                {t('companion.cloudSwitch')}
                <Switch ariaLabel={t('companion.cloudSwitch')} checked={live} disabled={!canUse} onCheckedChange={setCloud} />
            </div>
            <p className={muted}>{t('companion.cloudNote')}</p>
            {!info.managed ? <>
                <TextField type="password" autoComplete="off" spellCheck={false} maxLength={256}
                    aria-label={t('companion.cloudKey')} placeholder={t('companion.cloudKey')}
                    value={key} onChange={e => { setKey(e.target.value); setCloud(false) }} />
                <p className={muted}>{!canUse && t('companion.cloudMissing')} {t('companion.cloudKeyHint')}</p>
                {key ? <Button variant="ghost" onClick={() => { setKey(''); setCloud(false) }}>{t('companion.cloudForget')}</Button> : null}
            </> : null}
        </div> : null}
        {info.practice ? <Button className="w-full" variant="secondary" onClick={() => {
            location.assign(lab ? '/companion' : '/companion/lab')
        }}>{t(lab ? 'companion.labClose' : 'companion.labOpen')}</Button> : null}
    </>
    return <VoiceRoom key={revision} api={api} scope={scope} standalone close={() => {
        setRevision(v => v + 1)
        setCloud(false)
        setKey('')
    }} preview={{
        lab, settings, turnByTurn: !continuous,
        options: { engine: live ? 'gemini' : 'local', key: live ? key.trim() || undefined : undefined, speech }
    }} />
}

initializeTheme()
createRoot(document.getElementById('root')!).render(<I18nProvider><Preview /></I18nProvider>)
