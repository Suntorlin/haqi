/** Port for an embodied client. It receives a projection, never text, credentials,
 * a tool name or a microphone track. A receipt for motion cannot confirm a HAQI task. */
export type Mode = 'idle' | 'listening' | 'thinking' | 'speaking' | 'unavailable'
export type DeviceFrame = {
    epoch: string
    turn: number
    seq: number
    mode: Mode
    level: number
    expiresAt: number
}
export type Gesture = 'nod' | 'wave'
export type Motion = Pick<DeviceFrame, 'epoch' | 'turn' | 'seq' | 'expiresAt'> & { gesture: Gesture }
export type MotionReceipt = Pick<Motion, 'epoch' | 'turn' | 'seq'> & { state: 'accepted' | 'finished' | 'rejected' }
export type ArmPort = {
    /** A device-owned allowlist, not free-form model commands or joint coordinates. */
    gestures: readonly Gesture[]
    request: (motion: Motion, signal: AbortSignal) => Promise<MotionReceipt>
}
export type DevicePort = {
    show: (frame: DeviceFrame) => void
    arm?: ArmPort
}

export class Embodiment {
    private seq = 0
    private readonly epoch = crypto.randomUUID()
    private lastMotion = -1
    private currentTurn = 0
    constructor(private readonly port: DevicePort) {}

    project(turn: number, mode: Mode, level: number) {
        if (turn < this.currentTurn) return
        this.currentTurn = turn
        this.port.show({
            epoch: this.epoch, turn, seq: ++this.seq, mode, expiresAt: Date.now() + 2_000,
            level: mode === 'listening' && Number.isFinite(level) ? Math.max(0, Math.min(level, 1)) : 0
        })
    }

    /** Only the paired controller can call this. No model-to-arm dispatch in the web client.
     * A timeout means unknown, not "didn't move". Never retry an unacknowledged motion. */
    async gesture(turn: number, gesture: Gesture, signal: AbortSignal): Promise<MotionReceipt['state'] | 'unavailable' | 'unknown'> {
        const arm = this.port.arm
        if (turn !== this.currentTurn || turn <= this.lastMotion || !arm?.gestures.includes(gesture) || signal.aborted) return 'unavailable'
        this.lastMotion = turn
        const motion: Motion = { epoch: this.epoch, turn, seq: ++this.seq, gesture, expiresAt: Date.now() + 2_000 }
        const timer = new AbortController()
        const deadline = setTimeout(() => timer.abort(), 2_000)
        const stop = AbortSignal.any([signal, timer.signal])
        let abort!: () => void
        try {
            const interrupted = new Promise<undefined>(resolve => {
                abort = () => resolve(undefined)
                stop.addEventListener('abort', abort, { once: true })
            })
            const ack = await Promise.race([arm.request(motion, stop), interrupted])
            if (!ack || stop.aborted || this.currentTurn !== turn || Date.now() >= motion.expiresAt ||
                ack.epoch !== this.epoch || ack.seq !== motion.seq || ack.turn !== turn) return 'unknown'
            return ['accepted', 'finished', 'rejected'].includes(ack.state) ? ack.state : 'unknown'
        } catch { return 'unknown' }
        finally {
            clearTimeout(deadline)
            stop.removeEventListener('abort', abort)
        }
    }
}
