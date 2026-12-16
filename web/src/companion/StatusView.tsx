import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/lib/use-translation'
import { health, moodMinutes, moodRuns, seatedByDay, sittings, type Journal } from './journal'
import type { Mood } from './wellbeing'

/**
 * 小哈的背面：今天的心情图谱、坐了多久、近 7 天、通话和大脑是否正常。
 * 数据只来自这台设备的本地记录。颜色按 dataviz 校验过的 4 个分类色（浅色两色对比偏低，
 * 所以每个色块都有文字图例和下方的分钟数清单）。
 */

const MOODS: Exclude<Mood, 'away'>[] = ['calm', 'tense', 'happy', 'tired']
const css = `
.xh-viz { --surface:#ffffff; --ink:#0b0b0b; --ink-2:#52514e; --muted:#898781; --grid:#e1e0d9; --base:#c3c2b7; --away:#e9e8e3;
  --calm:#2a78d6; --tense:#eb6834; --happy:#1baf7a; --tired:#eda100; --seq:#2a78d6;
  --good:#0ca30c; --warn:#fab219; --bad:#d03b3b; }
[data-theme="dark"] .xh-viz { --surface:#1c1c1f; --ink:#f0efec; --ink-2:#c3c2b7; --muted:#898781; --grid:#2c2c2a; --base:#383835; --away:#2c2c2a;
  --calm:#3987e5; --tense:#d95926; --happy:#199e70; --tired:#c98500; --seq:#3987e5; }
.xh-viz { color: var(--ink); font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
.xh-card { background: var(--surface); border: 1px solid rgba(11,11,11,.10); border-radius: 16px; padding: 14px; position: relative; }
[data-theme="dark"] .xh-card { border-color: rgba(255,255,255,.10); }
.xh-tip { position: absolute; pointer-events: none; transform: translate(-50%, calc(-100% - 8px)); white-space: nowrap;
  background: var(--ink); color: var(--surface); font-size: 12px; padding: 4px 8px; border-radius: 6px; z-index: 2; }
`

type Tip = { x: number; y: number; text: string } | undefined
const hhmm = (t: number) => new Date(t).toTimeString().slice(0, 5)
const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime() }

function Card({ title, note, children, tip }: { title: string; note?: string; children: ReactNode; tip?: Tip }) {
    return (
        <section className="xh-card">
            <h2 className="text-body font-semibold">{title}</h2>
            {note ? <p className="mb-2 text-footnote" style={{ color: 'var(--ink-2)' }}>{note}</p> : <div className="mb-2" />}
            {children}
            {tip ? <span className="xh-tip" style={{ left: tip.x, top: tip.y }}>{tip.text}</span> : null}
        </section>
    )
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
    return (
        <div className="xh-card">
            <p className="text-footnote" style={{ color: 'var(--ink-2)' }}>{label}</p>
            <p className="text-title font-semibold">{value}</p>
            {note ? <p className="text-footnote" style={{ color: 'var(--muted)' }}>{note}</p> : null}
        </div>
    )
}

/** A status row never relies on colour alone: icon, label and value. */
function Row({ ok, label, value }: { ok: boolean | undefined; label: string; value: string }) {
    const icon = ok === undefined ? '–' : ok ? '✓' : '!'
    const color = ok === undefined ? 'var(--muted)' : ok ? 'var(--good)' : 'var(--bad)'
    return (
        <div className="flex items-center justify-between gap-3 py-1.5 text-body">
            <span className="flex items-center gap-2">
                <span aria-hidden className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[12px] font-bold text-white" style={{ background: color }}>{icon}</span>
                {label}
            </span>
            <span style={{ color: 'var(--ink-2)' }}>{value}</span>
        </div>
    )
}

export function StatusView({ log, live, back }: {
    log: Journal
    live: { calling: boolean; reconnecting: boolean; watching: boolean; brainRoom: boolean }
    back: () => void
}) {
    const { t } = useTranslation()
    const version = useSyncExternalStore(log.subscribe, log.snapshot)
    const [tip, setTip] = useState<{ card: string; tip: Tip }>()
    const now = Date.now()
    const data = useMemo(() => {
        const entries = log.all()
        const day = startOfDay(now)
        const runs = moodRuns(entries, day, now + 60_000)
        const sits = sittings(entries, day, now + 60_000)
        const from = Math.min(runs[0]?.from ?? now, sits[0]?.from ?? now, now - 2 * 3600_000)
        return { runs, sits, from, minutes: moodMinutes(runs), week: seatedByDay(entries, now), health: health(entries, day, now + 1) }
    }, [version, Math.floor(now / 60_000)])
    const { runs, sits, from, minutes, week, health: h } = data
    const span = Math.max(60_000, now - from)
    const seated = sits.reduce((n, s) => n + (s.to - s.from) / 60_000, 0)
    const longest = sits.reduce((n, s) => Math.max(n, (s.to - s.from) / 60_000), 0)
    const show = (card: string) => (text: string) => (e: React.PointerEvent<SVGElement>) => {
        const box = (e.currentTarget.ownerSVGElement ?? e.currentTarget).closest('section')!.getBoundingClientRect()
        setTip({ card, tip: { x: e.clientX - box.left, y: e.clientY - box.top, text } })
    }
    const hide = () => setTip(undefined)
    const tipFor = (card: string) => tip?.card === card ? tip.tip : undefined
    const W = 340
    const x = (time: number) => ((time - from) / span) * W
    const fmtMin = (m: number) => {
        const total = Math.round(m)
        if (total < 60) return t('companion.stats.m', { m: String(total) })
        return total % 60 ? t('companion.stats.hm', { h: String(Math.floor(total / 60)), m: String(total % 60) }) : t('companion.stats.h', { h: String(total / 60) })
    }
    const ticks = Array.from({ length: 5 }, (_, i) => from + (span * i) / 4)
    const maxWeek = Math.max(60, ...week.map(d => d.minutes))
    const moodLabel = (m: Mood) => t('companion.stats.mood.' + m)

    return (
        <div className="xh-viz space-y-3 pb-4">
            <style>{css}</style>
            <div className="flex items-center justify-between">
                <h1 className="text-headline font-semibold">{t('companion.stats.title')}</h1>
                <Button variant="ghost" onClick={back}>{t('companion.stats.back')}</Button>
            </div>

            <div className="grid grid-cols-2 gap-2">
                <Tile label={t('companion.stats.seated')} value={fmtMin(seated)} note={t('companion.stats.longest', { v: fmtMin(longest) })} />
                <Tile label={t('companion.stats.calls')} value={String(h.calls)} note={fmtMin(h.callMinutes)} />
                <Tile label={t('companion.stats.brain')} value={h.brain.n ? `${h.brain.answered}/${h.brain.n}` : '–'}
                    note={h.brain.p50s !== undefined ? t('companion.stats.median', { v: h.brain.p50s.toFixed(1) + 's' }) : undefined} />
                <Tile label={t('companion.stats.reply')} value={h.replyMs ? (h.replyMs.p50 / 1000).toFixed(2) + 's' : '–'}
                    note={h.replyMs ? t('companion.stats.p90', { v: (h.replyMs.p90 / 1000).toFixed(2) + 's' }) : undefined} />
            </div>

            <Card title={t('companion.stats.moodTitle')} note={t('companion.stats.moodNote')} tip={tipFor('mood')}>
                <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-footnote" style={{ color: 'var(--ink-2)' }}>
                    {MOODS.map(m => <span key={m} className="flex items-center gap-1">
                        <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: `var(--${m})` }} />{moodLabel(m)}</span>)}
                    <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: 'var(--away)' }} />{moodLabel('away')}</span>
                </div>
                <svg viewBox={`0 0 ${W} 86`} className="w-full" role="img" aria-label={t('companion.stats.moodTitle')} onPointerLeave={hide}>
                    <text x={0} y={10} fontSize={10} fill="var(--muted)">{t('companion.stats.laneMood')}</text>
                    <rect x={0} y={14} width={W} height={24} rx={4} fill="var(--away)" opacity={0.5} />
                    {runs.map(r => (
                        <rect key={'m' + r.from} x={x(r.from) + 1} y={14} width={Math.max(2, x(r.to) - x(r.from) - 2)} height={24} rx={4}
                            fill={`var(--${r.mood === 'away' ? 'away' : r.mood})`}
                            onPointerEnter={show('mood')(`${hhmm(r.from)}–${hhmm(r.to)} · ${moodLabel(r.mood)} · ${fmtMin((r.to - r.from) / 60_000)}`)}
                            onPointerDown={show('mood')(`${hhmm(r.from)}–${hhmm(r.to)} · ${moodLabel(r.mood)} · ${fmtMin((r.to - r.from) / 60_000)}`)} />
                    ))}
                    <text x={0} y={52} fontSize={10} fill="var(--muted)">{t('companion.stats.laneSeated')}</text>
                    {sits.map(s => (
                        <rect key={'s' + s.from} x={x(s.from) + 1} y={56} width={Math.max(2, x(s.to) - x(s.from) - 2)} height={10} rx={4} fill="var(--seq)"
                            onPointerEnter={show('mood')(`${hhmm(s.from)}–${hhmm(s.to)} · ${t('companion.stats.sat')} ${fmtMin((s.to - s.from) / 60_000)}`)}
                            onPointerDown={show('mood')(`${hhmm(s.from)}–${hhmm(s.to)} · ${t('companion.stats.sat')} ${fmtMin((s.to - s.from) / 60_000)}`)} />
                    ))}
                    <line x1={0} x2={W} y1={72} y2={72} stroke="var(--base)" strokeWidth={1} />
                    {ticks.map((tick, i) => (
                        <text key={tick} x={x(tick)} y={84} fontSize={10} fill="var(--muted)" textAnchor={i === 0 ? 'start' : i === 4 ? 'end' : 'middle'}>{hhmm(tick)}</text>
                    ))}
                </svg>
                {runs.length ? (
                    <div className="mt-2 space-y-1">
                        {[...MOODS].sort((a, b) => minutes[b] - minutes[a]).map(m => (
                            <div key={m} className="grid grid-cols-[4.5rem_1fr_6rem] items-center gap-2 text-footnote">
                                <span style={{ color: 'var(--ink-2)' }}>{moodLabel(m)}</span>
                                <svg viewBox="0 0 100 10" preserveAspectRatio="none" className="h-2.5 w-full">
                                    <rect x={0} y={0} height={10} rx={2} fill={`var(--${m})`}
                                        width={Math.max(minutes[m] ? 2 : 0, (minutes[m] / Math.max(1, ...MOODS.map(k => minutes[k]))) * 100)} />
                                </svg>
                                <span className="whitespace-nowrap text-right tabular-nums">{fmtMin(minutes[m])}</span>
                            </div>
                        ))}
                    </div>
                ) : <p className="text-footnote" style={{ color: 'var(--muted)' }}>{t('companion.stats.noMood')}</p>}
            </Card>

            <Card title={t('companion.stats.weekTitle')} note={t('companion.stats.weekNote')} tip={tipFor('week')}>
                <svg viewBox={`0 0 ${W} 120`} className="w-full" role="img" aria-label={t('companion.stats.weekTitle')} onPointerLeave={hide}>
                    {[0.5, 1].map(f => <line key={f} x1={0} x2={W} y1={100 - f * 84} y2={100 - f * 84} stroke="var(--grid)" strokeWidth={1} />)}
                    <text x={W} y={100 - 84 - 3} fontSize={10} fill="var(--muted)" textAnchor="end">{fmtMin(maxWeek)}</text>
                    {week.map((d, i) => {
                        const band = W / week.length
                        const h = (d.minutes / maxWeek) * 84
                        const cx = band * i + band / 2
                        const label = `${new Date(d.day).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric', weekday: 'short' })} · ${fmtMin(d.minutes)}`
                        return (
                            <g key={d.day}>
                                {h > 0 ? <path d={`M${cx - 12},100 V${100 - h + 4} q0,-4 4,-4 h16 q4,0 4,4 V100 Z`} fill="var(--seq)" opacity={i === week.length - 1 ? 1 : 0.75} /> : null}
                                <text x={cx} y={114} fontSize={10} textAnchor="middle" fill="var(--muted)">{new Date(d.day).toLocaleDateString(undefined, { weekday: 'narrow' })}</text>
                                {/* The hit target is the whole column, larger than the bar. */}
                                <rect x={band * i} y={0} width={band} height={104} fill="transparent" onPointerEnter={show('week')(label)} onPointerDown={show('week')(label)} />
                            </g>
                        )
                    })}
                    <line x1={0} x2={W} y1={100} y2={100} stroke="var(--base)" strokeWidth={1} />
                </svg>
            </Card>

            <Card title={t('companion.stats.healthTitle')}>
                <Row ok={live.brainRoom} label={t('companion.stats.room')} value={t(live.brainRoom ? 'companion.stats.on' : 'companion.stats.off')} />
                <Row ok={live.calling ? !live.reconnecting : undefined} label={t('companion.stats.line')}
                    value={t(live.calling ? live.reconnecting ? 'companion.stats.reconnecting' : 'companion.stats.connected' : 'companion.stats.idle')} />
                <Row ok={live.watching ? true : undefined} label={t('companion.stats.camera')} value={t(live.watching ? 'companion.stats.on' : 'companion.stats.off')} />
                <Row ok={h.reconnects <= 10} label={t('companion.stats.reconnects')} value={String(h.reconnects)} />
                <Row ok={!h.faults.length} label={t('companion.stats.faults')}
                    value={h.faults.length ? h.faults.map(f => `${t('companion.' + f.issue)} ×${f.count}`).join('，') : t('companion.stats.none')} />
                <Row ok={h.replyMs ? h.replyMs.p50 < 1500 : undefined} label={t('companion.stats.reply')}
                    value={h.replyMs ? `${(h.replyMs.p50 / 1000).toFixed(2)}s · ${t('companion.stats.turns', { n: String(h.replyMs.n) })}` : '–'} />
                <Row ok={h.brain.n ? h.brain.answered === h.brain.n : undefined} label={t('companion.stats.brain')}
                    value={h.brain.n ? `${h.brain.answered}/${h.brain.n} · ${h.brain.p50s?.toFixed(1) ?? '–'}s · ${t('companion.stats.steps', { n: String(h.brain.steps ?? 0) })}` : '–'} />
            </Card>

            <Card title={t('companion.stats.consultsTitle')}>
                {h.consults.length ? h.consults.map(c => (
                    <div key={c.t} className="flex items-start justify-between gap-3 border-t py-1.5 text-footnote first:border-t-0" style={{ borderColor: 'var(--grid)' }}>
                        <span className="min-w-0 break-words">
                            <span style={{ color: 'var(--muted)' }}>{hhmm(c.t)} </span>{c.q}
                        </span>
                        <span className="shrink-0 text-right tabular-nums" style={{ color: c.s === 'answered' ? 'var(--ink-2)' : 'var(--bad)' }}>
                            {t('companion.stats.status.' + c.s)} · {(c.ms / 1000).toFixed(1)}s · {c.steps}
                        </span>
                    </div>
                )) : <p className="text-footnote" style={{ color: 'var(--muted)' }}>{t('companion.stats.noConsults')}</p>}
            </Card>

            <Card title={t('companion.stats.remindTitle')}>
                {h.reminders.length ? h.reminders.map(r => (
                    <p key={r.t} className="py-0.5 text-footnote"><span style={{ color: 'var(--muted)' }}>{hhmm(r.t)} </span>{t('companion.stats.why.' + r.why)}</p>
                )) : <p className="text-footnote" style={{ color: 'var(--muted)' }}>{t('companion.stats.noReminders')}</p>}
            </Card>

            <p className="text-footnote" style={{ color: 'var(--muted)' }}>{t('companion.stats.privacy')}</p>
            <Button variant="ghost" onClick={() => { if (confirm(t('companion.stats.clearConfirm'))) log.clear() }}>{t('companion.stats.clear')}</Button>
        </div>
    )
}
