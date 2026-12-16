import type { Mood } from './wellbeing'

/**
 * 小哈的运行记录，只存在这台设备的浏览器里（localStorage），给「小哈的状态」页面画图用。
 * 心情每分钟记一个点（只在「看着我」开着时）；通话、重连、出错、应声延迟、大脑问答、提醒各记一条。
 * 不上传。保留 14 天，最多 20000 条。页面上可以一键清空。
 */
export type Entry =
    | { t: number; k: 'mood'; m: Mood; p: 0 | 1 }
    | { t: number; k: 'call'; a: 'start' | 'end' }
    | { t: number; k: 'reconnect' }
    | { t: number; k: 'fault'; issue: string }
    | { t: number; k: 'turn'; ms: number }
    | { t: number; k: 'consult'; q: string; s: string; ms: number; steps: number }
    | { t: number; k: 'remind'; why: 'seated' | 'tired' | 'night' }
    | { t: number; k: 'camera'; a: 'on' | 'off' }

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const STORAGE_NAME = 'xiaoha.journal.v1'
const KEEP_MS = 14 * 86_400_000
const MAX = 20_000

export class Journal {
    private entries?: Entry[]
    private listeners = new Set<() => void>()
    private version = 0

    constructor(private readonly store: Store | undefined = globalThis.localStorage) {}

    private load(): Entry[] {
        if (this.entries) return this.entries
        try {
            const raw = JSON.parse(this.store?.getItem(STORAGE_NAME) ?? '[]')
            this.entries = Array.isArray(raw) ? raw.filter(e => e && typeof e.t === 'number' && typeof e.k === 'string') : []
        } catch { this.entries = [] }
        return this.entries
    }

    add(entry: Entry) {
        const entries = this.load()
        entries.push(entry)
        const cutoff = entry.t - KEEP_MS
        let drop = 0
        while (drop < entries.length && (entries[drop].t < cutoff || entries.length - drop > MAX)) drop++
        if (drop) entries.splice(0, drop)
        try { this.store?.setItem(STORAGE_NAME, JSON.stringify(entries)) } catch { /* Full storage: keep it in memory for this visit. */ }
        this.version++
        for (const listener of this.listeners) listener()
    }

    all(): readonly Entry[] { return this.load() }

    clear() {
        this.entries = []
        this.store?.removeItem(STORAGE_NAME)
        this.version++
        for (const listener of this.listeners) listener()
    }

    subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
    snapshot = () => this.version
}

export const journal = new Journal()

/* ─── Summaries the dashboard draws ─────────────────────────────────────────── */

export type Sitting = { from: number; to: number }
export type MoodRun = { from: number; to: number; mood: Mood }

const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime() }

/** Consecutive minutes in front of the camera; a gap of 3 minutes or more ends a sitting. */
export function sittings(entries: readonly Entry[], from: number, to: number): Sitting[] {
    const out: Sitting[] = []
    for (const e of entries) {
        if (e.k !== 'mood' || e.t < from || e.t >= to || !e.p) continue
        const last = out.at(-1)
        if (last && e.t - last.to < 3 * 60_000) last.to = e.t + 60_000
        else out.push({ from: e.t, to: e.t + 60_000 })
    }
    return out
}

/** Mood points merged into runs, with gaps over two minutes left empty. */
export function moodRuns(entries: readonly Entry[], from: number, to: number): MoodRun[] {
    const out: MoodRun[] = []
    for (const e of entries) {
        if (e.k !== 'mood' || e.t < from || e.t >= to) continue
        const mood: Mood = e.p ? e.m : 'away'
        const last = out.at(-1)
        if (last && last.mood === mood && e.t - last.to < 2 * 60_000) last.to = e.t + 60_000
        else out.push({ from: e.t, to: e.t + 60_000, mood })
    }
    return out
}

export function moodMinutes(runs: MoodRun[]): Record<Mood, number> {
    const total: Record<Mood, number> = { happy: 0, calm: 0, tense: 0, tired: 0, away: 0 }
    for (const r of runs) total[r.mood] += Math.round((r.to - r.from) / 60_000)
    return total
}

/** Minutes seated per day for the last `days` days, oldest first. */
export function seatedByDay(entries: readonly Entry[], now: number, days = 7): { day: number; minutes: number }[] {
    const today = startOfDay(now)
    const out: { day: number; minutes: number }[] = []
    for (let i = days - 1; i >= 0; i--) {
        const day = today - i * 86_400_000
        const minutes = sittings(entries, day, day + 86_400_000).reduce((n, s) => n + (s.to - s.from) / 60_000, 0)
        out.push({ day, minutes: Math.round(minutes) })
    }
    return out
}

function quantile(values: number[], q: number) {
    if (!values.length) return undefined
    const sorted = [...values].sort((a, b) => a - b)
    return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
}

export type Health = {
    calls: number
    callMinutes: number
    reconnects: number
    faults: { issue: string; count: number }[]
    replyMs?: { p50: number; p90: number; n: number }
    brain: { n: number; answered: number; p50s?: number; p90s?: number; steps?: number }
    consults: Extract<Entry, { k: 'consult' }>[]
    reminders: Extract<Entry, { k: 'remind' }>[]
}

export function health(entries: readonly Entry[], from: number, to: number): Health {
    const day = entries.filter(e => e.t >= from && e.t < to)
    let calls = 0, callMs = 0, open: number | undefined
    for (const e of day) {
        if (e.k !== 'call') continue
        if (e.a === 'start') { calls++; open = e.t }
        else if (open !== undefined) { callMs += e.t - open; open = undefined }
    }
    // A call still going counts up to now.
    if (open !== undefined) callMs += Math.max(0, Math.min(to, Date.now()) - open)
    const faults = new Map<string, number>()
    for (const e of day) if (e.k === 'fault') faults.set(e.issue, (faults.get(e.issue) ?? 0) + 1)
    const turns = day.flatMap(e => e.k === 'turn' ? [e.ms] : [])
    const consults = day.flatMap(e => e.k === 'consult' ? [e] : [])
    const answered = consults.filter(c => c.s === 'answered')
    const seconds = answered.map(c => c.ms / 1000)
    return {
        calls,
        callMinutes: Math.round(callMs / 60_000),
        reconnects: day.filter(e => e.k === 'reconnect').length,
        faults: [...faults].map(([issue, count]) => ({ issue, count })).sort((a, b) => b.count - a.count),
        replyMs: turns.length ? { p50: quantile(turns, 0.5)!, p90: quantile(turns, 0.9)!, n: turns.length } : undefined,
        brain: {
            n: consults.length, answered: answered.length,
            p50s: quantile(seconds, 0.5), p90s: quantile(seconds, 0.9),
            steps: quantile(answered.map(c => c.steps), 0.5)
        },
        consults: consults.slice(-8).reverse(),
        reminders: day.flatMap(e => e.k === 'remind' ? [e] : []).reverse()
    }
}
