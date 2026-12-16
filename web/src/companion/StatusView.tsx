import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from '@/lib/use-translation'
import { health, moodMinutes, moodRuns, seatedByDay, sittings, type Journal } from './journal'
import type { Mood } from './wellbeing'

/**
 * 小哈的背面：像翻过机身看它的状态屏。
 * 顶部是一块和 H01 屏幕同色的主卡；下面是心情、坐姿、近 7 天、运转体征和今天的事。
 * 数据只来自这台设备的本地记录。心情用 dataviz 校验过的 4 个分类色（浅色下两色对比偏低，
 * 所以每块都有文字和百分比）；状态色只和图标、文字一起出现。
 */

const MOODS: Exclude<Mood, 'away'>[] = ['calm', 'tense', 'happy', 'tired']
const css = `
.xh { --page:#fff7e4; --card:#ffffff; --ink:#193235; --ink-2:#4f6467; --muted:#8a9a9c; --line:rgba(25,50,53,.10); --track:#f3ead6;
  --screen:#10262a; --glow:#75ebdc; --screen-ink:#edfffd; --screen-2:#9fc7c3; --amber:#f76b30;
  --calm:#2a78d6; --tense:#eb6834; --happy:#1baf7a; --tired:#eda100; --away:#e7dfcc; --seq:#2a78d6;
  --good:#0ca30c; --warn:#fab219; --bad:#d03b3b;
  color: var(--ink); font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
[data-theme="dark"] .xh { --page:#121417; --card:#1c1c1f; --ink:#f0efec; --ink-2:#c3c2b7; --muted:#898781; --line:rgba(255,255,255,.08); --track:#26272b;
  --screen:#0b1d20; --calm:#3987e5; --tense:#d95926; --happy:#199e70; --tired:#c98500; --away:#2c2c2a; --seq:#3987e5; }
.xh-card { background: var(--card); border-radius: 22px; padding: 16px; position: relative;
  box-shadow: 0 1px 0 var(--line), 0 8px 24px -16px rgba(25,50,53,.35); }
.xh-screen { background: radial-gradient(120% 90% at 85% 10%, rgba(117,235,220,.18), transparent 60%), var(--screen);
  color: var(--screen-ink); border-radius: 28px; padding: 20px; position: relative; overflow: hidden;
  box-shadow: inset 0 0 0 6px rgba(255,255,255,.04), 0 14px 30px -18px rgba(16,38,42,.9); }
.xh-eyebrow { font-size: 12px; letter-spacing: .08em; color: var(--muted); }
.xh-big { font-size: 40px; line-height: 1.05; font-weight: 650; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
.xh-num { font-size: 22px; font-weight: 650; letter-spacing: -.01em; }
.xh-tip { position: absolute; pointer-events: none; transform: translate(-50%, calc(-100% - 10px)); white-space: nowrap;
  background: var(--ink); color: var(--card); font-size: 12px; padding: 5px 9px; border-radius: 8px; z-index: 3; }
.xh-sheet { background: #fff7e4; }
[data-theme="dark"] .xh-sheet { background: #121417; }
.xh-pill { display:inline-flex; align-items:center; gap:6px; border-radius:999px; padding:4px 10px; font-size:12px; }
`

type Tip = { x: number; y: number; text: string } | undefined
const hhmm = (t: number) => new Date(t).toTimeString().slice(0, 5)
const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime() }

/** 小哈 on its own status screen, wearing the face for the user's current mood. */
function Face({ mood }: { mood?: Mood }) {
    const eyes = mood === 'happy'
        ? <g fill="none" stroke="var(--glow)" strokeWidth="5" strokeLinecap="round"><path d="M18 32 q8 -12 16 0" /><path d="M46 32 q8 -12 16 0" /></g>
        : mood === 'tired'
            ? <g fill="var(--glow)"><rect x="18" y="28" width="16" height="7" rx="3.5" /><rect x="46" y="28" width="16" height="7" rx="3.5" /></g>
            : mood === 'away' || !mood
                ? <g fill="var(--glow)" opacity=".7"><rect x="18" y="29" width="16" height="5" rx="2.5" /><rect x="46" y="29" width="16" height="5" rx="2.5" /></g>
                : <g fill="var(--glow)"><rect x="20" y="20" width="12" height="20" rx="6" /><rect x="48" y="20" width="12" height="20" rx="6" /></g>
    // Tense: brows pulled down to the middle. Tired: inner ends up, a worried look, not an angry one.
    const brows = mood === 'tense'
        ? <g fill="var(--glow)"><rect x="17" y="12" width="17" height="4" rx="2" transform="rotate(12 25 14)" /><rect x="46" y="12" width="17" height="4" rx="2" transform="rotate(-12 55 14)" /></g>
        : mood === 'tired'
            ? <g fill="var(--glow)"><rect x="17" y="14" width="17" height="4" rx="2" transform="rotate(-14 25 16)" /><rect x="46" y="14" width="17" height="4" rx="2" transform="rotate(14 55 16)" /></g>
            : null
    const mouth = mood === 'happy' ? 'M30 46 q10 10 20 0' : mood === 'tense' || mood === 'tired' ? 'M32 50 q8 -5 16 0' : 'M32 47 q8 6 16 0'
    return (
        <svg viewBox="0 0 80 64" className="h-16 w-20" aria-hidden>
            <rect x="1" y="1" width="78" height="62" rx="18" fill="rgba(255,255,255,.04)" stroke="rgba(117,235,220,.25)" />
            {brows}{eyes}
            <circle cx="16" cy="44" r="4" fill="#fa9a7d" opacity=".75" /><circle cx="64" cy="44" r="4" fill="#fa9a7d" opacity=".75" />
            <path d={mouth} fill="none" stroke="var(--glow)" strokeWidth="4" strokeLinecap="round" />
        </svg>
    )
}

function Section({ title, aside, children, tip }: { title: string; aside?: ReactNode; children: ReactNode; tip?: Tip }) {
    return (
        <section className="xh-card">
            <div className="mb-3 flex items-baseline justify-between gap-3">
                <h2 className="text-body font-semibold">{title}</h2>
                {aside ? <span className="text-footnote" style={{ color: 'var(--muted)' }}>{aside}</span> : null}
            </div>
            {children}
            {tip ? <span className="xh-tip" style={{ left: tip.x, top: tip.y }}>{tip.text}</span> : null}
        </section>
    )
}

/** A vital sign: icon + label + value, never colour alone. */
function Vital({ ok, label, value }: { ok: boolean | undefined; label: string; value: string }) {
    const icon = ok === undefined ? '–' : ok ? '✓' : '!'
    const color = ok === undefined ? 'var(--muted)' : ok ? 'var(--good)' : 'var(--bad)'
    return (
        <div className="rounded-2xl p-3" style={{ background: 'var(--track)' }}>
            <div className="flex items-center gap-1.5 text-footnote" style={{ color: 'var(--ink-2)' }}>
                <span aria-hidden className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold text-white" style={{ background: color }}>{icon}</span>
                {label}
            </div>
            <p className="mt-1 truncate text-body font-semibold tabular-nums">{value}</p>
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
        const lastMood = [...entries].reverse().find(e => e.k === 'mood')
        const current = lastMood && lastMood.k === 'mood' && now - lastMood.t < 3 * 60_000 ? (lastMood.p ? lastMood.m : 'away') : undefined
        return { runs, sits, from, current, minutes: moodMinutes(runs), week: seatedByDay(entries, now), health: health(entries, day, now + 1) }
    }, [version, Math.floor(now / 60_000)])
    const { runs, sits, from, current, minutes, week, health: h } = data
    const span = Math.max(60_000, now - from)
    const seated = sits.reduce((n, s) => n + (s.to - s.from) / 60_000, 0)
    const longest = sits.reduce((n, s) => Math.max(n, (s.to - s.from) / 60_000), 0)
    const show = (card: string, text: string) => (e: React.PointerEvent<Element>) => {
        const box = e.currentTarget.closest('section')!.getBoundingClientRect()
        setTip({ card, tip: { x: e.clientX - box.left, y: e.clientY - box.top, text } })
    }
    const hide = () => setTip(undefined)
    const tipFor = (card: string) => tip?.card === card ? tip.tip : undefined
    const fmtMin = (m: number) => {
        const total = Math.round(m)
        if (total < 60) return t('companion.stats.m', { m: String(total) })
        return total % 60 ? t('companion.stats.hm', { h: String(Math.floor(total / 60)), m: String(total % 60) }) : t('companion.stats.h', { h: String(total / 60) })
    }
    const moodLabel = (m: Mood) => t('companion.stats.mood.' + m)
    const W = 340
    const x = (time: number) => ((time - from) / span) * W

    // One line that says whether 小哈 is all right: everything that needs a look, counted.
    const issues = [
        !live.brainRoom, live.calling && live.reconnecting, h.faults.length > 0,
        h.brain.n > h.brain.answered, Boolean(h.replyMs && h.replyMs.p50 >= 1500)
    ].filter(Boolean).length
    const moodTotal = MOODS.reduce((n, m) => n + minutes[m], 0)
    const weekAvg = week.reduce((n, d) => n + d.minutes, 0) / Math.max(1, week.filter(d => d.minutes).length)
    const maxWeek = Math.max(60, ...week.map(d => d.minutes))
    const events = [
        ...h.consults.map(c => ({ t: c.t, ok: c.s === 'answered', kind: 'brain' as const, text: c.q, meta: `${t('companion.stats.status.' + c.s)} · ${(c.ms / 1000).toFixed(1)}s · ${t('companion.stats.stepsN', { n: String(c.steps) })}` })),
        ...h.reminders.map(r => ({ t: r.t, ok: true, kind: 'remind' as const, text: t('companion.stats.why.' + r.why), meta: t('companion.stats.reminded') }))
    ].sort((a, b) => b.t - a.t).slice(0, 10)

    return (
        <div className="xh space-y-4">
            <style>{css}</style>
            <div className="flex items-center justify-between pt-1">
                <button type="button" onClick={back} className="xh-pill" style={{ background: 'var(--card)', color: 'var(--ink-2)', boxShadow: '0 1px 0 var(--line)' }}>
                    ‹ {t('companion.stats.back')}
                </button>
                <span className="xh-eyebrow">{t('companion.stats.today')} · {new Date(now).toLocaleDateString(undefined, { month: 'long', day: 'numeric', weekday: 'short' })}</span>
            </div>

            <section className="xh-screen" aria-label={t('companion.stats.title')}>
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <span className="xh-pill" style={{ background: 'rgba(255,255,255,.08)', color: 'var(--screen-ink)' }}>
                            <span aria-hidden className="inline-block h-2 w-2 rounded-full" style={{ background: issues ? 'var(--warn)' : 'var(--glow)', boxShadow: `0 0 8px ${issues ? 'var(--warn)' : 'var(--glow)'}` }} />
                            {issues ? t('companion.stats.issues', { n: String(issues) }) : t('companion.stats.allGood')}
                        </span>
                        <p className="mt-4 text-footnote" style={{ color: 'var(--screen-2)' }}>{t('companion.stats.seated')}</p>
                        <p className="xh-big" style={{ color: 'var(--glow)' }}>{fmtMin(seated)}</p>
                        <p className="mt-1 text-footnote" style={{ color: 'var(--screen-2)' }}>{t('companion.stats.longest', { v: fmtMin(longest) })}</p>
                        <p className="text-footnote" style={{ color: 'var(--screen-ink)' }}>
                            {current ? t('companion.stats.now', { mood: t('companion.mood.' + current) }) : t('companion.stats.notWatching')}
                        </p>
                    </div>
                    <Face mood={current} />
                </div>
                <div className="mt-5 grid grid-cols-3 gap-2 border-t pt-4" style={{ borderColor: 'rgba(255,255,255,.08)' }}>
                    {[
                        [t('companion.stats.calls'), String(h.calls), fmtMin(h.callMinutes)],
                        [t('companion.stats.reply'), h.replyMs ? (h.replyMs.p50 / 1000).toFixed(2) + 's' : '–', h.replyMs ? t('companion.stats.p90', { v: (h.replyMs.p90 / 1000).toFixed(1) + 's' }) : ' '],
                        [t('companion.stats.brain'), h.brain.n ? `${h.brain.answered}/${h.brain.n}` : '–', h.brain.p50s !== undefined ? t('companion.stats.median', { v: h.brain.p50s.toFixed(0) + 's' }) : ' ']
                    ].map(([label, value, note]) => (
                        <div key={label} className="min-w-0">
                            <p className="truncate text-[11px]" style={{ color: 'var(--screen-2)' }}>{label}</p>
                            <p className="xh-num tabular-nums">{value}</p>
                            <p className="truncate text-[11px]" style={{ color: 'var(--screen-2)' }}>{note}</p>
                        </div>
                    ))}
                </div>
            </section>

            <Section title={t('companion.stats.moodTitle')} aside={t('companion.stats.guess')} tip={tipFor('mood')}>
                {moodTotal ? (
                    <div className="mb-4">
                        {/* One whole, split by mood: share printed where it fits, names in the legend below. */}
                        <div className="flex h-9 w-full gap-[2px] overflow-hidden rounded-xl" role="img" aria-label={t('companion.stats.mix')}>
                            {MOODS.filter(m => minutes[m]).map(m => {
                                const share = minutes[m] / moodTotal
                                return (
                                    <div key={m} className="flex items-center justify-center text-[12px] font-semibold"
                                        style={{ width: `${share * 100}%`, background: `var(--${m})`, color: m === 'tired' ? '#0b0b0b' : '#fff' }}
                                        onPointerEnter={show('mood', `${moodLabel(m)} · ${fmtMin(minutes[m])}`)} onPointerDown={show('mood', `${moodLabel(m)} · ${fmtMin(minutes[m])}`)} onPointerLeave={hide}>
                                        {share >= 0.12 ? Math.round(share * 100) + '%' : ''}
                                    </div>
                                )
                            })}
                        </div>
                        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-footnote" style={{ color: 'var(--ink-2)' }}>
                            {MOODS.map(m => <span key={m} className="flex items-center gap-1.5">
                                <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: `var(--${m})` }} />{moodLabel(m)} <span style={{ color: 'var(--muted)' }}>{fmtMin(minutes[m])}</span></span>)}
                        </div>
                    </div>
                ) : <p className="mb-3 text-footnote" style={{ color: 'var(--muted)' }}>{t('companion.stats.noMood')}</p>}
                <svg viewBox={`0 0 ${W} 74`} className="w-full" role="img" aria-label={t('companion.stats.dayline')} onPointerLeave={hide}>
                    <rect x={0} y={6} width={W} height={22} rx={11} fill="var(--track)" />
                    {runs.map(r => {
                        const label = `${hhmm(r.from)}–${hhmm(r.to)} · ${moodLabel(r.mood)} · ${fmtMin((r.to - r.from) / 60_000)}`
                        return <rect key={'m' + r.from} x={x(r.from) + 1} y={6} width={Math.max(3, x(r.to) - x(r.from) - 2)} height={22} rx={8}
                            fill={`var(--${r.mood})`} onPointerEnter={show('mood', label)} onPointerDown={show('mood', label)} />
                    })}
                    {sits.map(s => {
                        const label = `${hhmm(s.from)}–${hhmm(s.to)} · ${t('companion.stats.sat')} ${fmtMin((s.to - s.from) / 60_000)}`
                        return <g key={'s' + s.from} onPointerEnter={show('mood', label)} onPointerDown={show('mood', label)}>
                            <rect x={x(s.from) + 1} y={38} width={Math.max(3, x(s.to) - x(s.from) - 2)} height={6} rx={3} fill="var(--ink)" opacity={0.75} />
                            <rect x={x(s.from)} y={32} width={Math.max(8, x(s.to) - x(s.from))} height={18} fill="transparent" />
                        </g>
                    })}
                    {[0, 0.5, 1].map(f => (
                        <text key={f} x={f * W} y={66} fontSize={10} fill="var(--muted)" textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}>
                            {f === 1 ? t('companion.stats.nowShort') : hhmm(from + span * f)}
                        </text>
                    ))}
                </svg>
                <p className="text-[11px]" style={{ color: 'var(--muted)' }}>{t('companion.stats.daylineNote')}</p>
            </Section>

            <Section title={t('companion.stats.weekTitle')} aside={t('companion.stats.avg', { v: fmtMin(weekAvg) })} tip={tipFor('week')}>
                <svg viewBox={`0 0 ${W} 132`} className="w-full" role="img" aria-label={t('companion.stats.weekTitle')} onPointerLeave={hide}>
                    {week.map((d, i) => {
                        const band = W / week.length
                        const cx = band * i + band / 2
                        const h = (d.minutes / maxWeek) * 96
                        const today = i === week.length - 1
                        const label = `${new Date(d.day).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric', weekday: 'short' })} · ${fmtMin(d.minutes)}`
                        return (
                            <g key={d.day} onPointerEnter={show('week', label)} onPointerDown={show('week', label)}>
                                <rect x={cx - 11} y={8} width={22} height={96} rx={11} fill="var(--track)" />
                                {h > 0 ? <rect x={cx - 11} y={104 - Math.max(h, 22)} width={22} height={Math.max(h, 22)} rx={11}
                                    fill={today ? 'var(--amber)' : 'var(--seq)'} opacity={today ? 1 : 0.85} /> : null}
                                <text x={cx} y={124} fontSize={11} textAnchor="middle" fill={today ? 'var(--ink)' : 'var(--muted)'} fontWeight={today ? 700 : 400}>
                                    {today ? t('companion.stats.todayShort') : new Date(d.day).toLocaleDateString(undefined, { weekday: 'narrow' })}
                                </text>
                                <rect x={band * i} y={0} width={band} height={110} fill="transparent" />
                            </g>
                        )
                    })}
                    {weekAvg > 0 ? <line x1={4} x2={W - 4} y1={104 - (weekAvg / maxWeek) * 96} y2={104 - (weekAvg / maxWeek) * 96}
                        stroke="var(--ink)" strokeOpacity={0.35} strokeDasharray="3 4" /> : null}
                </svg>
            </Section>

            <Section title={t('companion.stats.healthTitle')} aside={issues ? t('companion.stats.issues', { n: String(issues) }) : t('companion.stats.allGood')}>
                <div className="grid grid-cols-2 gap-2">
                    <Vital ok={live.brainRoom} label={t('companion.stats.room')} value={t(live.brainRoom ? 'companion.stats.on' : 'companion.stats.off')} />
                    <Vital ok={live.calling ? !live.reconnecting : undefined} label={t('companion.stats.line')}
                        value={t(live.calling ? live.reconnecting ? 'companion.stats.reconnecting' : 'companion.stats.connected' : 'companion.stats.idle')} />
                    <Vital ok={live.watching ? true : undefined} label={t('companion.stats.camera')} value={t(live.watching ? 'companion.stats.on' : 'companion.stats.off')} />
                    <Vital ok={h.reconnects <= 20} label={t('companion.stats.reconnects')} value={String(h.reconnects)} />
                    <Vital ok={!h.faults.length} label={t('companion.stats.faults')}
                        value={h.faults.length ? h.faults.map(f => `${t('companion.' + f.issue)}×${f.count}`).join(' ') : t('companion.stats.none')} />
                    <Vital ok={h.brain.n ? h.brain.answered === h.brain.n : undefined} label={t('companion.stats.brain')}
                        value={h.brain.n ? `${h.brain.answered}/${h.brain.n} · ${t('companion.stats.steps', { n: String(h.brain.steps ?? 0) })}` : '–'} />
                </div>
            </Section>

            <Section title={t('companion.stats.eventsTitle')}>
                {events.length ? (
                    <ol className="relative ml-1 space-y-3 border-l pl-4" style={{ borderColor: 'var(--line)' }}>
                        {events.map(e => (
                            <li key={e.kind + e.t} className="relative">
                                <span aria-hidden className="absolute -left-[21px] top-1 inline-flex h-3 w-3 rounded-full ring-4"
                                    style={{ background: e.kind === 'remind' ? 'var(--amber)' : e.ok ? 'var(--seq)' : 'var(--bad)', ['--tw-ring-color' as string]: 'var(--card)' }} />
                                <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                                    {hhmm(e.t)} · {t(e.kind === 'remind' ? 'companion.stats.kindRemind' : 'companion.stats.kindBrain')}
                                </p>
                                <p className="break-words text-footnote">{e.text}</p>
                                <p className="text-[11px]" style={{ color: e.ok ? 'var(--ink-2)' : 'var(--bad)' }}>{e.ok ? '' : '! '}{e.meta}</p>
                            </li>
                        ))}
                    </ol>
                ) : <p className="text-footnote" style={{ color: 'var(--muted)' }}>{t('companion.stats.noEvents')}</p>}
            </Section>

            <div className="flex items-center justify-between gap-3 px-1">
                <p className="text-[11px]" style={{ color: 'var(--muted)' }}>{t('companion.stats.privacy')}</p>
                <button type="button" className="xh-pill shrink-0" style={{ color: 'var(--ink-2)', boxShadow: 'inset 0 0 0 1px var(--line)' }}
                    onClick={() => { if (confirm(t('companion.stats.clearConfirm'))) log.clear() }}>{t('companion.stats.clear')}</button>
            </div>
        </div>
    )
}
