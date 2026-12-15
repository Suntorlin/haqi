import { companionArea, type CompanionContext, type CompanionDecision } from '@hapi/protocol'
import type { ApiClient } from '@/api/client'
import { AudioError, capture, HOTWORDS, speak, type AudioProblem } from './audio'
import { arithmeticReply, converse, explainSource, FRESH_MS, normalizeSpeech, present, type Exchange, type Scope, type Topic, type Turn } from './dialogue'
import { readWork, type ReadPort } from './haqi'
import { Embodiment, type DevicePort, type Mode } from './device'
import { VoiceCall, type CallOptions } from './call'
import type { BrainProgress, Mark } from './cerebellum'

export type VoicePort = ReadPort & Pick<ApiClient, 'getDictationStatus' | 'transcribeAudio' | 'askCompanion' | 'resolveCompanion'>
export type MediaPort = {
    capture: typeof capture
    speak: typeof speak
    visible: () => boolean
}
type Issue = AudioProblem | 'timeout' | 'stale' | 'noModel' | 'uncertain'
type Stage = 'idle' | 'starting' | 'listening' | 'transcribing' | 'checking' | 'chatting' | 'speaking' | 'submitting'
type State = {
    calling?: boolean
    stage: Stage
    mode: Mode
    level: number
    voicing: boolean
    transcript: string
    turn?: Turn
    issue?: Issue
    loop: boolean
    barge: boolean
    armed: boolean
    readAloud: boolean
    /** 大脑房间：还在等 HAQI 回复的问题。 */
    brain?: BrainProgress[]
}
const initial: State = { stage: 'idle', mode: 'idle', voicing: false, level: 0, transcript: '', loop: false, barge: false, armed: false, readAloud: true }
const browser: MediaPort = { capture, speak, visible: () => !document.hidden }

/** One owner per window. Only the current turn may publish audio, UI changes or device cues.
 * Interrupt cancels media and inference, not an external write that may already have reached HAQI. */
export class CompanionSession {
    private state: State = initial
    private readonly listeners = new Set<() => void>()
    private readonly body: Embodiment
    private serial = 0
    private current?: AbortController
    private monitoring?: AbortController
    private finish?: () => void
    private topic: Topic | null = null
    private history: Exchange[] = []
    private lastChat = 0
    private spokenProposal = false
    private expiry?: ReturnType<typeof setTimeout>
    /** The caller made a sound while a lookup was in flight. */
    private overlap = false
    private deadline?: ReturnType<typeof setTimeout>
    private call?: VoiceCall
    private lastVolume = 0

    constructor(private readonly api: VoicePort, private readonly home: Scope, private readonly media: MediaPort = browser, external?: DevicePort) {
        this.body = new Embodiment({
            arm: external?.arm,
            show: frame => {
                this.state = { ...this.state, mode: frame.mode, level: frame.level }
                try { external?.show(frame) } catch { /* A disconnected display never takes down a turn. */ }
            }
        })
    }

    snapshot = () => this.state
    subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
    get scope() { return this.topic?.scope ?? this.home }
    finishSpeaking = () => this.finish?.()

    private set(patch: Partial<State>) {
        this.state = { ...this.state, ...patch }
        const { stage, level, issue, voicing, calling } = this.state
        const mode = stage === 'listening' || (calling && stage === 'idle') ? 'listening' : voicing ? 'speaking'
            : stage !== 'idle' ? 'thinking' : issue ? 'unavailable' : 'idle'
        this.body.project(this.serial, mode, level, this.state.brain?.length ?? 0)
        for (const listener of this.listeners) listener()
    }

    /** Trusted device controller only, never called from an answer, transcript or tool. */
    gesture(kind: 'nod' | 'wave', signal: AbortSignal) {
        return this.body.gesture(this.serial, kind, signal)
    }

    setBarge(value: boolean) {
        if (!value) {
            this.monitoring?.abort()
            this.monitoring = undefined
        }
        this.set({ barge: value && this.state.loop, armed: value && this.state.armed })
    }

    setLoop(value: boolean) {
        if (!value) this.setBarge(false)
        this.set({ loop: value && this.state.readAloud })
    }
    setSound(value: boolean) {
        if (!value) this.setBarge(false)
        this.set({ readAloud: value, loop: value && this.state.loop })
        if (!value && (this.state.voicing || this.state.stage === 'speaking')) this.interrupt()
    }

    interrupt = () => {
        this.overlap = false
        this.serial++
        clearTimeout(this.deadline)
        this.current?.abort()
        this.current = undefined
        this.finish = undefined
        const unknown = this.state.stage === 'submitting'
        this.set({ stage: 'idle', level: 0, armed: false, voicing: false, transcript: '', ...(unknown && { issue: 'uncertain' as const }) })
    }

    reset = (offline = false) => {
        const uncertain = this.state.stage === 'submitting'
        this.endCall()
        this.discard()
        clearTimeout(this.expiry)
        this.topic = null
        this.history = []
        this.set({ turn: undefined, barge: false, loop: false, issue: uncertain ? 'uncertain' : offline ? 'failed' : undefined })
    }

    endCall = () => {
        const old = this.call
        this.call = undefined
        old?.close()
        this.interrupt()
        if (this.state.calling || this.state.brain) this.set({ calling: false, brain: undefined })
    }

    quiet = () => {
        this.call?.mute()
        this.interrupt()
    }

    useWorkspace = () => {
        if (this.call?.options.engine !== 'trial') return
        this.call.useWorkspace()
        this.interrupt()
        this.set({ turn: undefined, issue: undefined })
    }

    async startCall(options: CallOptions) {
        if (this.call || this.state.stage === 'submitting' || this.state.turn?.receipt?.confirmation) return
        this.interrupt()
        // A duplex call owns playback and its microphone. Do not inherit a
        // muted, single-turn session or lose the last list's live reference.
        this.set({ calling: true, stage: 'starting', issue: undefined, readAloud: true, loop: false, barge: false })
        const current = () => this.call === call
        const failed = (issue: AudioProblem, fatal: boolean) => {
            if (!current()) return
            if (fatal) this.endCall()
            else if (this.overlap && this.current) {
                // A cough or background voice while a lookup runs: keep waiting for that answer.
                this.overlap = false
                return
            } else this.interrupt()
            this.set({ issue })
        }
        const call: VoiceCall = new VoiceCall(this.api, options, {
            listening: () => { if (current()) this.set({ stage: 'idle' }) },
            level: value => {
                if (!current() || Math.abs(this.lastVolume - value) < .035) return
                this.lastVolume = value
                this.set({ level: value })
            },
            began: () => {
                if (!current()) return
                // Sound alone only stops playback. A lookup in flight keeps running until a new
                // sentence is committed (question → run → begin replaces it) or the sound turns out to be noise.
                if (this.current && !this.state.voicing && this.state.stage !== 'speaking') {
                    this.overlap = true
                    this.set({ issue: undefined })
                    return
                }
                this.interrupt()
                this.set({ stage: 'listening', issue: undefined })
            },
            speaking: () => this.state.voicing,
            caption: transcript => {
                // A tentative caption must not consume the last receipt or cursor.
                if (current() && this.state.stage === 'listening') this.set({ transcript })
            },
            question: async words => {
                this.overlap = false
                if (current()) await this.run(undefined, undefined, undefined, words)
            },
            heard: transcript => {
                if (current()) this.set({ transcript, stage: 'checking', voicing: false, turn: undefined })
            },
            answered: (question, text, finished) => {
                if (!current()) return
                this.set({ stage: finished ? 'idle' : 'speaking', voicing: !finished, transcript: '' })
                if (text.trim()) this.show({ ...present(question, { text }), cloud: true })
            },
            fault: failed,
            brain: progress => { if (current()) this.set({ brain: progress.length ? progress : undefined }) },
            // 只有测试页预先放了收集数组才记录。只记事件名和时间，不记内容。
            mark: (what: Mark, at: number) => { (window as { __xiaohaMarks?: { mark: Mark; at: number }[] }).__xiaohaMarks?.push({ mark: what, at }) }
        })
        this.call = call
        try { await call.open() }
        catch (error) {
            failed(error instanceof AudioError ? error.issue : options.engine === 'local' ? 'failed' : 'cloudFailed', true)
        }
    }

    private discard() {
        const confirmation = this.state.turn?.receipt?.confirmation
        if (confirmation) {
            void this.api.resolveCompanion({ confirmation, decision: 'cancel' }, AbortSignal.timeout(2500)).catch(() => {})
        }
    }

    private show(turn: Turn) {
        clearTimeout(this.expiry)
        this.set({ turn })
        const lifespan = turn.chat ? 300_000 : turn.checked ? Math.max(0, turn.checked + FRESH_MS - Date.now()) : FRESH_MS
        this.expiry = setTimeout(() => {
            if (this.state.turn !== turn) return
            this.topic = null
            this.history = []
            this.set({ turn: undefined, issue: !this.current && turn.checked ? 'stale' : undefined })
        }, lifespan)
    }

    private begin(stage: Stage) {
        this.interrupt()
        this.current = new AbortController()
        this.set({ issue: undefined, stage })
        return this.current.signal
    }

    private guard(signal: AbortSignal, stage: Stage, ms: number) {
        signal.throwIfAborted()
        this.set({ stage })
        clearTimeout(this.deadline)
        this.deadline = setTimeout(() => {
            if (signal.aborted) return
            this.interrupt()
            this.set({ issue: stage === 'submitting' ? 'uncertain' : 'timeout' })
        }, ms)
    }

    /** Only a reviewed, still-visible proposal has this control. Speech and model output have no path to it. */
    async decide(decision: CompanionDecision['decision']) {
        const turn = this.state.turn
        const confirmation = turn?.receipt?.confirmation
        if (!turn || !confirmation || !turn.checked || Date.now() >= turn.checked + FRESH_MS || !this.media.visible()) return
        const signal = this.begin('submitting')
        this.guard(signal, 'submitting', 25_000)
        this.set({ turn: undefined, transcript: turn.question })
        try {
            const reply = await this.api.resolveCompanion({ confirmation, decision }, signal)
            signal.throwIfAborted()
            if (!reply.receipt) throw Error('Missing receipt')
            clearTimeout(this.deadline)
            this.set({ stage: 'checking' })
            this.show(present(turn.question, reply))
            if (this.spokenProposal && this.state.readAloud && this.media.visible()) {
                await this.play(reply.text, signal, false).catch(() => {
                    if (!signal.aborted) this.set({ issue: 'noVoice' })
                })
            }
        } catch {
            if (!signal.aborted) this.set({ stage: 'checking', issue: decision === 'apply' ? 'uncertain' : 'failed' })
        } finally {
            if (!signal.aborted) this.interrupt()
        }
    }

    private async hear(signal: AbortSignal) {
        this.guard(signal, 'starting', 15_000)
        if (!(await this.api.getDictationStatus()).available) throw new AudioError('unsupported')
        signal.throwIfAborted()
        const blob = await this.media.capture(signal, done => {
            if (signal.aborted) return
            this.finish = done
            this.guard(signal, 'listening', 33_000)
        }, level => { if (!signal.aborted) this.set({ level }) })
        return this.transcribe(blob, signal)
    }

    private async transcribe(blob: Blob, signal: AbortSignal) {
        signal.throwIfAborted()
        this.finish = undefined
        this.guard(signal, 'transcribing', 20_000)
        const data = await this.api.transcribeAudio(blob, { hotwords: HOTWORDS, signal })
        signal.throwIfAborted()
        const question = normalizeSpeech(data.text)
        if (!question) throw new AudioError('silent')
        return question
    }

    /** When enabled, a fresh capture opens only after actual playout. A second controller
     * can cut the speaker without cancelling the new recording or submitting a proposal. */
    private async play(text: string, signal: AbortSignal, allowInterruption: boolean): Promise<Blob | undefined> {
        if (this.call) {
            const start = () => { if (!signal.aborted) this.set({ voicing: true }) }
            this.set({ stage: 'speaking' })
            try {
                await this.call.speak(text, signal, start)
            } catch {
                // Keep the receipt visible even when the platform has no Chinese voice.
                signal.throwIfAborted()
                await this.media.speak(text, signal, start)
            }
            return
        }
        const output = new AbortController()
        const monitor = new AbortController()
        let interrupted = false
        let recording: Promise<Blob | undefined> | undefined
        const playback = AbortSignal.any([signal, output.signal])
        const input = AbortSignal.any([signal, monitor.signal])
        try {
            this.set({ stage: 'speaking' })
            await this.media.speak(text, playback, () => {
                if (playback.aborted) return
                this.set({ voicing: true })
                if (!allowInterruption || !this.state.barge || !this.media.visible()) return
                this.monitoring = monitor
                recording = this.media.capture(input, finish => {
                    if (input.aborted || playback.aborted || !this.state.barge) return
                    interrupted = true
                    this.monitoring = undefined
                    this.finish = finish
                    output.abort()
                    this.set({ voicing: false, armed: false, transcript: '' })
                    this.guard(signal, 'listening', 33_000)
                }, level => { if (interrupted && !input.aborted) this.set({ level }) }, {
                    armed: () => { if (!input.aborted) this.set({ armed: true }) }
                }).catch(() => {
                    if (!input.aborted) this.setBarge(false)
                    return undefined
                })
            })
            signal.throwIfAborted()
            if (!interrupted) return
            const blob = await recording
            signal.throwIfAborted()
            if (!blob) throw new AudioError('silent')
            return blob
        } finally {
            monitor.abort()
            if (this.monitoring === monitor) this.monitoring = undefined
        }
    }

    private remember(turn: Turn) {
        if (!turn.chat || turn !== this.state.turn) return
        this.history = [...this.history, { question: turn.question, reply: turn.answer.text }].slice(-4)
        this.lastChat = Date.now()
    }

    async run(typed?: string, replay?: Turn, captured?: Blob, spokenText?: string) {
        if (this.state.stage === 'submitting') return
        const signal = this.begin(typed || replay ? 'checking' : 'starting')
        let again = false
        let interruption: Blob | undefined
        try {
            let result = replay
            if (!result) {
                const previous = this.state.turn
                const prior = previous?.receipt
                if (prior?.confirmation) {
                    this.discard()
                    this.set({ turn: undefined })
                }
                const question = typed?.trim() || spokenText || await (captured ? this.transcribe(captured, signal) : this.hear(signal))
                signal.throwIfAborted()
                this.set({ turn: undefined, transcript: question })
                this.guard(signal, 'checking', 10_000)
                const source = explainSource(question, previous) ?? arithmeticReply(question, previous)
                const { turn, topic } = source ? { turn: source, topic: this.topic } : await converse(this.home, this.topic, question, s => readWork(this.api, s),
                    signal, Date.now, async q => {
                        const area = companionArea(q)
                        this.guard(signal, area || prior?.cursor ? 'checking' : 'chatting', 26_000)
                        if (Date.now() - this.lastChat > 300_000) this.history = []
                        const audio = !this.state.readAloud ? 'muted' : typed === undefined ? 'voice' : 'text'
                        const context: CompanionContext = {}
                        if (prior?.cursor && !prior.confirmation) context.cursor = prior.cursor
                        const scope = this.scope
                        if (scope.kind === 'session') context.sessionId = scope.id
                        if (area === 'schedules' || prior?.area === 'schedules') context.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
                        const args = [q, this.history, signal, audio] as const
                        return Object.keys(context).length ? this.api.askCompanion(...args, context) : this.api.askCompanion(...args)
                    }, prior?.cursor && !prior.confirmation ? prior.area : undefined)
                signal.throwIfAborted()
                this.topic = topic
                if (!turn) return
                result = turn
                if (!turn.chat) this.history = []
                this.spokenProposal = typed === undefined && Boolean(turn.receipt?.confirmation)
                this.show(turn)
                // An open microphone never accepts a decision. Stop it before displaying a proposal.
                if (turn.receipt?.confirmation && this.call) {
                    this.endCall()
                    return
                }
                if (typed !== undefined || !this.state.readAloud) this.remember(turn)
            }
            clearTimeout(this.deadline)
            if (result.checked !== undefined && Date.now() >= result.checked + FRESH_MS) {
                this.set({ turn: undefined, issue: 'stale' })
                return
            }
            // The user started talking while this lookup ran: show the answer, do not talk over them.
            if (this.overlap && !replay) return
            if (replay || (typed === undefined && this.state.readAloud)) {
                const interactive = !replay && Boolean(result.chat || result.checked &&
                    (!result.receipt || ['read', 'catalog', 'clarify'].includes(result.receipt.outcome)))
                interruption = await this.play(result.answer.text, signal, interactive)
                signal.throwIfAborted()
                // The browser cannot reliably tell us how many words were heard.
                // Never teach the next turn that an interrupted answer was played in full.
                if (!replay && !interruption) this.remember(result)
                again = !this.call && interactive && this.state.loop && this.media.visible()
            }
        } catch (error) {
            if (!signal.aborted) this.set({ issue: error instanceof AudioError ? error.issue : this.state.stage === 'chatting' ? 'noModel' : 'failed' })
        } finally {
            if (!signal.aborted) {
                this.interrupt()
                if (again) void this.run(undefined, undefined, interruption)
            }
        }
    }
}
