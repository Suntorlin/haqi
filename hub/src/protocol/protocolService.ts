import { randomUUID } from 'node:crypto'

import {
    canUse,
    formatHaqiAddress,
    HAQI_ASK_DEADLINE,
    HAQI_FIND_KINDS,
    HAQI_PAIR_LIMIT_PER_HOUR,
    HAQI_SEND_LIMIT_PER_MINUTE,
    HAQI_XIAOHA_DIGEST_MAX_WAIT_MS,
    HAQI_XIAOHA_MAX_CHARS,
    haqiCapability,
    haqiError,
    parseHaqiAddress,
    toolsForRole,
    type HaqiAddress,
    type HaqiBaseRole,
    type HaqiContext,
    type HaqiErrorBody,
    type HaqiFindKind,
    type HaqiMessageKind,
    type HaqiRole,
    type HaqiStatsView
} from '@hapi/protocol/haqiProtocol'

/**
 * The hub side of the HAQI protocol v1 (shared/src/haqiProtocol.ts): who a session is, what it may see, and how a
 * message from one session reaches another. The routes in web/routes/protocol.ts call it; tests give it a fake host.
 */

// ─── What the service reads from the hub ─────────────────────────────────────

export type ProtocolSession = {
    id: string
    active: boolean
    thinking: boolean
    pendingRequests: number
    title: string
    path: string | null
    machineId: string | null
    employeeId: string | null
    tags: string[]
    archived: boolean
    createdAt: number
    updatedAt: number
    /** The session took in external (untrusted) content: it may not message another employee. */
    inboundTainted?: boolean
}

/** A status report that waits for 小哈. */
export type ProtocolNotice = { id: string; fromSessionId: string; fromName: string; text: string; createdAt: number }

export type ProtocolGroup = {
    id: string
    name: string
    kind: 'chat' | 'task'
    employeeId: string | null
    archived: boolean
    status: string | null
    goal: string | null
    leadSessionId: string | null
    members: Array<{ sessionId: string; role: string }>
    note: string | null
    updatedAt: number
}

export type ProtocolEmployee = { id: string; name: string; status: string; mainSessionId: string | null; machineId: string }
export type ProtocolEmployeeSession = { employeeId: string; role: 'clone' | 'worker'; spawnedBy: string | null; title: string }
export type ProtocolSchedule = { id: string; name: string; enabled: boolean; nextRunAt: number | null; timezone: string; employeeId: string | null; spec: unknown }
export type ProtocolRun = { status: string; startedAt: number; summary: string | null }
export type ProtocolReport = { id: string; title: string; status: string; sessionId: string | null; markdown: string; updatedAt: number }
export type ProtocolTurn = { userPreview: string | null; assistantPreview: string | null; status: 'open' | 'closed'; updatedAt: number }
export type ProtocolNeed = { kind: string; label: string; detail: string; at: number }
export type DeliveryResult = { delivered: string[]; failed: Array<{ sessionId: string; error: string }> }

export interface ProtocolHost {
    now(): number
    /** The employee whose sessions are 小哈; null when the hub has no 小哈. */
    brainEmployeeId(): string | null
    sessions(namespace: string): ProtocolSession[]
    session(namespace: string, sessionId: string): ProtocolSession | null
    machines(namespace: string): Array<{ id: string; name: string; active: boolean }>
    groups(namespace: string): ProtocolGroup[]
    employees(namespace: string): ProtocolEmployee[]
    employeeSession(namespace: string, sessionId: string): ProtocolEmployeeSession | null
    /** The employee's state package and open issues, for whoami. */
    employeeBrief(namespace: string, employeeId: string): Promise<string>
    /** Starts or reaches the employee's main session; returns its id. */
    wakeEmployee(namespace: string, employeeId: string): Promise<string>
    reviewSessionIds(namespace: string): Set<string>
    inScheduledRun(sessionId: string): boolean
    schedules(namespace: string): ProtocolSchedule[]
    scheduleRuns(namespace: string, scheduleId: string, limit: number): ProtocolRun[]
    reports(namespace: string, limit: number): ProtocolReport[]
    report(namespace: string, reportId: string): ProtocolReport | null
    turns(sessionId: string, limit: number): ProtocolTurn[]
    /** The text of the newest user messages of a session, oldest first. */
    recentUserTexts(sessionId: string, limit: number): string[]
    /** What waits for the user, as the 小哈 workbench counts it; read with the caller's own login. */
    attention(namespace: string, authorization: string): Promise<ProtocolNeed[]>
    /** Per employee: reports with a decide block not answered, main-session asks without a report, unread reports. */
    employeeAttention(namespace: string): Array<{ employeeId: string; name: string; decide: number; unclosed: number; unread: number; waiting?: string[] }>
    createGroup(namespace: string, name: string, description: string): string
    addMember(namespace: string, groupId: string, sessionId: string): void
    /** A command line into a group: it goes on the timeline and reaches the target sessions. */
    post(namespace: string, groupId: string, line: { actorSessionId: string; actorName: string; targetSessionIds: string[]; text: string }): Promise<DeliveryResult>
    /** A chat line into a group: it goes on the timeline and reaches no session. */
    say(namespace: string, groupId: string, line: { actorSessionId: string; actorName: string; text: string }): Promise<void>
    /** Starts an offline session again; returns its id (which may be new), or null. */
    resume(namespace: string, sessionId: string): Promise<string | null>
    /** Puts text straight into a live session; false when it is offline. */
    sendDirect(sessionId: string, text: string): Promise<boolean>
    push(namespace: string, notice: { title: string; body: string; url: string }): Promise<void>
    /** Status reports for 小哈: they wait here instead of waking it. */
    notices: {
        add(namespace: string, notice: { fromSessionId: string; fromName: string; text: string }): void
        pending(namespace: string): ProtocolNotice[]
        markDelivered(ids: string[]): void
        namespacesWaitingSince(before: number): string[]
        /** Drops reports older than the keep time. */
        prune?(): void
    }
}

/** The waiting status reports as one block for 小哈, oldest first; null when none wait. */
export function formatNoticeDigest(notices: ProtocolNotice[], now: number): string | null {
    if (notices.length === 0) return null
    const minutes = Math.max(1, Math.round((now - notices[0]!.createdAt) / 60_000))
    const lines = notices.map((notice) => {
        const at = new Date(notice.createdAt)
        const hhmm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
        return `- ${hhmm} ${notice.fromName}（session/${notice.fromSessionId}）：${notice.text.replace(/\s+/g, ' ').trim()}`
    })
    return [`[HAQI 汇报汇总 · ${notices.length} 条 · 最早一条在 ${minutes} 分钟前]`, ...lines].join('\n')
}

export class ProtocolError extends Error {
    constructor(readonly body: HaqiErrorBody, readonly status: number) {
        super(body.error)
    }
}

const STATUS: Record<HaqiErrorBody['code'], number> = {
    forbidden: 403, not_found: 404, offline: 503, timeout: 504, needs_confirmation: 409, invalid: 400, rate_limited: 429
}

function fail(code: HaqiErrorBody['code'], error: string, next: string): never {
    throw new ProtocolError(haqiError(code, error, next), STATUS[code])
}

/** Never show a credential-looking excerpt to another session. Same rule as the 小哈 text path. */
export function safeText(raw: string | null | undefined, max = 120): string {
    const text = (raw ?? '').replace(/\s+/g, ' ').trim()
    if (!text) return ''
    if (/bearer |(?:password|api.?key|token|secret|口令|令牌|密钥|密码|验证码|私钥)|[a-zA-Z0-9_+-]{40,}/i.test(text)) return '(hidden: it may hold a credential)'
    return text.length > max ? text.slice(0, max) + '…' : text
}

const VOICE_MARK = '[小哈语音'
const ENVELOPE_MARK = '[HAQI 消息'
const PROTOCOL_GROUP_NAME = 'HAQI 会话互通'

type Thread = {
    namespace: string
    from: string
    to: string[]
    deadlineAt: number
    answered: boolean
    timer: ReturnType<typeof setTimeout> | null
}

export type ResolvedRole = HaqiRole & { sessionId: string; employeeId: string | null }

export class ProtocolService {
    private readonly threads = new Map<string, Thread>()
    private readonly sends = new Map<string, number[]>()
    /** Messages per "sender employee or session → target employee" in the last hour. */
    private readonly pairSends = new Map<string, number[]>()
    /** Pairs 小哈 was told about in this hour, so one loop gives one notice. */
    private readonly pairNoticed = new Map<string, number>()
    private noticeSweep: ReturnType<typeof setInterval> | null = null

    constructor(private readonly host: ProtocolHost) {}

    // ─── Self ────────────────────────────────────────────────────────────────

    role(namespace: string, sessionId: string): ResolvedRole {
        const session = this.host.session(namespace, sessionId)
        const row = this.host.employeeSession(namespace, sessionId)
        const employeeId = session?.employeeId ?? row?.employeeId ?? null
        let base: HaqiBaseRole = 'session'
        if (employeeId && employeeId === this.host.brainEmployeeId()) {
            base = 'xiaoha'
        } else if (employeeId) {
            const employee = this.host.employees(namespace).find((item) => item.id === employeeId)
            base = employee?.mainSessionId === sessionId ? 'employee_main' : row?.role === 'clone' ? 'employee_clone' : 'employee_worker'
        }
        const contexts: HaqiContext[] = []
        const inTask = this.host.groups(namespace).some((group) => group.kind === 'task' && !group.archived
            && (group.leadSessionId === sessionId || group.members.some((member) => member.sessionId === sessionId)))
        if (inTask) contexts.push('task')
        if (this.host.reviewSessionIds(namespace).has(sessionId)) contexts.push('review')
        if (this.host.inScheduledRun(sessionId) || (session?.tags ?? []).includes('scheduled')) contexts.push('scheduled')
        return { base, contexts, sessionId, employeeId }
    }

    async whoami(namespace: string, sessionId: string, brief = false): Promise<{ role: ResolvedRole; tools: string[]; text: string }> {
        const role = this.role(namespace, sessionId)
        const tools = toolsForRole(role)
        if (brief) return { role, tools, text: '' }
        const session = this.host.session(namespace, sessionId)
        const lines = [
            `Address: session/${sessionId}`,
            `Role: ${role.base}${role.contexts.length ? ` (also in: ${role.contexts.join(', ')})` : ''}`,
            `Title: ${safeText(session?.title) || '(none)'}`,
            `Machine: ${session?.machineId ? `machine/${session.machineId}` : 'unknown'}`
        ]
        const groups = this.host.groups(namespace).filter((group) => !group.archived && group.members.some((member) => member.sessionId === sessionId))
        for (const group of groups) {
            lines.push(`Group: group/${group.id} · ${safeText(group.name, 60)} (${group.kind})`)
            if (group.note) lines.push(`  Latest note: ${safeText(group.note, 600)}`)
        }
        const brain = this.host.brainEmployeeId()
        lines.push(`小哈: ${brain ? `employee/${brain} (send to "xiaoha")` : 'not set on this hub'}`)
        lines.push(`Tools you can use: ${tools.join(', ')}`)
        if (role.employeeId) {
            lines.push('', await this.host.employeeBrief(namespace, role.employeeId))
        }
        return { role, tools, text: lines.join('\n') }
    }

    /**
     * Writes 小哈 may not do on a voice request. The voice text can be misheard, so a write waits until the user
     * types in the 小哈 session. Every other session and every read passes.
     */
    guard(namespace: string, sessionId: string, tool: string): void {
        const capability = haqiCapability(tool)
        if (!capability) fail('invalid', `Unknown tool ${tool}`, 'Call whoami to see the tools you can use.')
        const role = this.role(namespace, sessionId)
        if (!canUse(capability, role)) {
            fail('forbidden', `Your role (${role.base}) cannot use ${tool}.`, 'Call whoami to see your tools, or give the job to the main session of your employee.')
        }
        if (role.base !== 'xiaoha' || capability.risk !== 'confirm') return
        // The newest message a person sent: typed, or spoken (the voice marker). HAQI's own injected lines do not count.
        const human = this.host.recentUserTexts(sessionId, 20)
            .filter((text) => text.includes(VOICE_MARK) || !(/^\s*\[HAQI/.test(text) || text.includes('[HAQI_GROUP_TASK_CONTEXT]')))
            .at(-1) ?? ''
        if (human.includes(VOICE_MARK)) {
            fail('needs_confirmation', `${tool} changes HAQI data, and this request came by voice.`,
                'Do not do it now. In the 小哈说 line, say what you want to do. Ask the user to confirm by typing in the 小哈 session in HAQI. When the user confirms by typing, call the tool again.')
        }
    }

    // ─── Look ────────────────────────────────────────────────────────────────

    find(namespace: string, sessionId: string, kind: HaqiFindKind, query?: string, limit = 30): string {
        if (!(kind in HAQI_FIND_KINDS)) fail('invalid', `Unknown kind ${kind}`, `Use one of: ${Object.keys(HAQI_FIND_KINDS).join(', ')}.`)
        const words = (query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
        const match = (...parts: Array<string | null | undefined>) => {
            const text = parts.filter(Boolean).join(' ').toLowerCase()
            return words.every((word) => text.includes(word))
        }
        const max = Math.min(Math.max(limit, 1), 100)
        const lines: string[] = []
        switch (kind) {
            case 'session': {
                const employees = new Map(this.host.employees(namespace).map((employee) => [employee.id, employee.name]))
                const rows = this.host.sessions(namespace)
                    .filter((session) => !session.archived && match(session.title, session.path, session.id, session.employeeId ? employees.get(session.employeeId) : null))
                    .sort((a, b) => Number(b.active) - Number(a.active) || b.updatedAt - a.updatedAt)
                for (const session of rows.slice(0, max)) {
                    const state = !session.active ? 'offline' : session.thinking ? 'busy' : 'online'
                    const owner = session.employeeId ? ` · employee/${session.employeeId} (${safeText(employees.get(session.employeeId), 30)})` : ''
                    const self = session.id === sessionId ? ' (you)' : ''
                    lines.push(`- session/${session.id}${self} · ${safeText(session.title, 80) || '(no title)'} · ${state}${session.machineId ? ` · machine/${session.machineId}` : ''}${owner}`)
                }
                break
            }
            case 'employee':
                for (const employee of this.host.employees(namespace).filter((item) => match(item.name, item.id)).slice(0, max)) {
                    const main = employee.mainSessionId ? this.host.session(namespace, employee.mainSessionId) : null
                    const brain = employee.id === this.host.brainEmployeeId() ? ' · 小哈' : ''
                    lines.push(`- employee/${employee.id} · ${safeText(employee.name, 40)} · ${employee.status} · main session ${main?.active ? 'online' : 'offline'}${brain}`)
                }
                break
            case 'machine': {
                const sessions = this.host.sessions(namespace)
                for (const machine of this.host.machines(namespace).filter((item) => match(item.name, item.id)).slice(0, max)) {
                    const live = sessions.filter((session) => session.machineId === machine.id && session.active)
                    lines.push(`- machine/${machine.id} · ${safeText(machine.name, 40)} · ${machine.active ? 'online' : 'offline'} · ${live.length} live sessions, ${live.filter((session) => session.thinking).length} busy`)
                }
                break
            }
            case 'group':
            case 'task': {
                const want = kind === 'group' ? 'chat' : 'task'
                const rows = this.host.groups(namespace)
                    .filter((group) => group.kind === want && !group.archived && match(group.name, group.goal, group.id))
                    .sort((a, b) => b.updatedAt - a.updatedAt)
                for (const group of rows.slice(0, max)) {
                    const extra = kind === 'task' ? ` · ${group.status ?? 'unknown'}` : ` · ${group.members.length} sessions`
                    lines.push(`- ${kind}/${group.id} · ${safeText(group.name, 80)}${extra}`)
                }
                break
            }
            case 'schedule':
                for (const schedule of this.host.schedules(namespace).filter((item) => match(item.name, item.id)).slice(0, max)) {
                    const next = schedule.nextRunAt ? new Date(schedule.nextRunAt).toISOString() : 'none'
                    lines.push(`- schedule/${schedule.id} · ${safeText(schedule.name, 60)} · ${schedule.enabled ? 'active' : 'paused'} · next ${next}${schedule.employeeId ? ` · employee/${schedule.employeeId}` : ''}`)
                }
                break
            case 'report':
                for (const report of this.host.reports(namespace, 200).filter((item) => match(item.title, item.id)).slice(0, max)) {
                    lines.push(`- report/${report.id} · ${safeText(report.title, 80)} · ${report.status} · ${new Date(report.updatedAt).toISOString()}`)
                }
                break
        }
        return lines.length > 0 ? lines.join('\n') : `No ${kind} found${query ? ` for "${query}"` : ''}.`
    }

    get(namespace: string, sessionId: string, ref: string, turns = 0): string {
        const match = ref.trim().match(/^(session|employee|machine|group|task|schedule|report)\/([A-Za-z0-9_-]{1,128})$/)
        if (!match) fail('invalid', `"${ref}" is not an address.`, 'Write kind/id, for example session/abc123. Call find to get addresses.')
        const [, kind, id] = match as unknown as [string, HaqiFindKind, string]
        const missing = (): never => fail('not_found', `${kind}/${id} does not exist.`, `Call find with kind=${kind} to get the addresses.`)
        switch (kind) {
            case 'session': {
                const session = this.host.session(namespace, id) ?? missing()
                const lines = [
                    `session/${session.id} · ${safeText(session.title, 120) || '(no title)'}`,
                    `State: ${!session.active ? 'offline' : session.thinking ? 'busy' : 'online'}${session.pendingRequests ? ` · ${session.pendingRequests} requests wait for the user` : ''}`,
                    `Machine: ${session.machineId ? `machine/${session.machineId}` : 'unknown'} · folder ${safeText(session.path, 200) || 'unknown'}`
                ]
                if (session.employeeId) lines.push(`Employee: employee/${session.employeeId}`)
                const groups = this.host.groups(namespace).filter((group) => !group.archived && group.members.some((member) => member.sessionId === id))
                if (groups.length) lines.push(`Groups: ${groups.map((group) => `${group.kind === 'task' ? 'task' : 'group'}/${group.id}`).join(', ')}`)
                if (turns > 0) {
                    if (!this.canReadTurns(namespace, sessionId, session)) {
                        lines.push('Turns: hidden. Only 小哈 and sessions of the same employee can read the turns of a session.')
                    } else {
                        for (const turn of this.host.turns(id, Math.min(turns, 10))) {
                            lines.push(`- [${turn.status}] user: ${safeText(turn.userPreview, 200)} → agent: ${safeText(turn.assistantPreview, 300)}`)
                        }
                    }
                }
                return lines.join('\n')
            }
            case 'employee': {
                const employee = this.host.employees(namespace).find((item) => item.id === id) ?? missing()
                const sessions = this.host.sessions(namespace).filter((session) => session.employeeId === id && !session.archived)
                return [
                    `employee/${employee.id} · ${safeText(employee.name, 40)} · ${employee.status}${employee.id === this.host.brainEmployeeId() ? ' · 小哈' : ''}`,
                    `Main session: ${employee.mainSessionId ? `session/${employee.mainSessionId}` : 'none'} · default machine machine/${employee.machineId}`,
                    `Live sessions: ${sessions.filter((session) => session.active).map((session) => `session/${session.id}`).join(', ') || 'none'}`
                ].join('\n')
            }
            case 'machine': {
                const machine = this.host.machines(namespace).find((item) => item.id === id) ?? missing()
                const live = this.host.sessions(namespace).filter((session) => session.machineId === id && session.active)
                return [`machine/${machine.id} · ${safeText(machine.name, 40)} · ${machine.active ? 'online' : 'offline'}`,
                    ...live.slice(0, 30).map((session) => `- session/${session.id} · ${safeText(session.title, 80)} · ${session.thinking ? 'busy' : 'online'}`)].join('\n')
            }
            case 'group':
            case 'task': {
                const group = this.host.groups(namespace).find((item) => item.id === id && item.kind === (kind === 'group' ? 'chat' : 'task')) ?? missing()
                const lines = [`${kind}/${group.id} · ${safeText(group.name, 120)}${group.status ? ` · ${group.status}` : ''}${group.archived ? ' · archived' : ''}`]
                if (group.goal) lines.push(`Goal: ${safeText(group.goal, 300)}`)
                if (group.leadSessionId) lines.push(`Lead: session/${group.leadSessionId}`)
                lines.push(`Sessions: ${group.members.map((member) => `session/${member.sessionId}${member.role !== 'member' ? ` (${member.role})` : ''}`).join(', ') || 'none'}`)
                if (group.note) lines.push(`Latest note: ${safeText(group.note, 1200)}`)
                return lines.join('\n')
            }
            case 'schedule': {
                const schedule = this.host.schedules(namespace).find((item) => item.id === id) ?? missing()
                const runs = this.host.scheduleRuns(namespace, id, 5)
                return [
                    `schedule/${schedule.id} · ${safeText(schedule.name, 80)} · ${schedule.enabled ? 'active' : 'paused'} · ${JSON.stringify(schedule.spec)} ${schedule.timezone}`,
                    `Next run: ${schedule.nextRunAt ? new Date(schedule.nextRunAt).toISOString() : 'none'}`,
                    ...runs.map((run) => `- ${new Date(run.startedAt).toISOString()} · ${run.status}${run.summary ? ` · ${safeText(run.summary, 160)}` : ''}`)
                ].join('\n')
            }
            case 'report': {
                const report = this.host.report(namespace, id) ?? missing()
                const body = report.markdown.length > 20_000 ? report.markdown.slice(0, 20_000) + '\n…(cut at 20000 characters)' : report.markdown
                return `report/${report.id} · ${report.title} · ${report.status} · ${new Date(report.updatedAt).toISOString()}\n\n${body}`
            }
        }
        return missing()
    }

    private canReadTurns(namespace: string, readerId: string, target: ProtocolSession): boolean {
        if (readerId === target.id) return true
        const reader = this.role(namespace, readerId)
        if (reader.base === 'xiaoha') return true
        return Boolean(reader.employeeId && reader.employeeId === target.employeeId)
    }

    async stats(namespace: string, sessionId: string, view: HaqiStatsView, authorization = ''): Promise<string> {
        const role = this.role(namespace, sessionId)
        if (role.base !== 'xiaoha' && role.base !== 'employee_main') {
            fail('forbidden', 'Only 小哈 and the main session of an employee can read workspace stats.', 'Send the question to xiaoha.')
        }
        const now = this.host.now()
        switch (view) {
            case 'attention': {
                const needs = await this.host.attention(namespace, authorization)
                const ledger = this.host.employeeAttention(namespace).filter((row) => row.decide + row.unclosed + row.unread > 0)
                if (needs.length === 0 && ledger.length === 0) return 'Nothing waits for the user now.'
                const count = (kind: string) => needs.filter((need) => need.kind === kind).length
                const lines = needs.length === 0 ? [] : [
                    `${needs.length} items wait for the user: ${count('decision')} decisions, ${count('draft')} drafts, ${count('verdict')} reports to accept, ${count('request')} sessions that wait for an answer.`,
                    ...needs.slice(0, 20).map((need) => `- [${need.kind}] ${safeText(need.label, 60)} · ${safeText(need.detail, 80)}`)
                ]
                if (ledger.length > 0) {
                    // The employees' ledgers: every job of a main session ends with a report.
                    lines.push('Employees (to decide = a report asks a choice; no report = a user message got no report; unread = reports the user has not opened):')
                    for (const row of ledger.sort((a, b) => (b.decide + b.unclosed) - (a.decide + a.unclosed) || b.unread - a.unread)) {
                        lines.push(`- employee/${row.employeeId} (${safeText(row.name, 30)}) · ${row.decide} to decide · ${row.unclosed} no report · ${row.unread} unread`)
                        for (const thing of (row.waiting ?? []).slice(0, 5)) lines.push(`  - ${safeText(thing, 60)}`)
                    }
                }
                return lines.join('\n')
            }
            case 'load': {
                const sessions = this.host.sessions(namespace).filter((session) => session.active)
                const lines = [`${sessions.length} live sessions, ${sessions.filter((session) => session.thinking).length} busy, ${sessions.filter((session) => session.pendingRequests > 0).length} wait for the user.`]
                for (const machine of this.host.machines(namespace)) {
                    const mine = sessions.filter((session) => session.machineId === machine.id)
                    lines.push(`- machine/${machine.id} · ${safeText(machine.name, 40)} · ${machine.active ? 'online' : 'offline'} · ${mine.length} live, ${mine.filter((session) => session.thinking).length} busy`)
                }
                return lines.join('\n')
            }
            case 'health': {
                const since = now - 7 * 86_400_000
                const tasks = this.host.groups(namespace).filter((group) => group.kind === 'task' && group.updatedAt >= since)
                const byStatus = (status: string) => tasks.filter((task) => task.status === status).length
                const runs = this.host.schedules(namespace).flatMap((schedule) => this.host.scheduleRuns(namespace, schedule.id, 50)).filter((run) => run.startedAt >= since)
                const byRun = (status: string) => runs.filter((run) => run.status === status).length
                return [
                    `Last 7 days. Tasks: ${tasks.length} changed · ${byStatus('done')} done · ${byStatus('abandoned')} abandoned · ${byStatus('active') + byStatus('guiding')} open.`,
                    `Scheduled runs: ${runs.length} · ${byRun('done')} done · ${byRun('failed')} failed · ${byRun('skipped')} skipped · ${byRun('running') + byRun('waiting')} still open.`
                ].join('\n')
            }
        }
        return fail('invalid', `Unknown view ${String(view)}`, 'Use attention, load or health.')
    }

    // ─── Talk ────────────────────────────────────────────────────────────────

    async send(namespace: string, fromId: string, input: { to: string; kind: HaqiMessageKind; text: string; thread?: string; deadlineMinutes?: number }): Promise<{ thread: string; delivered: string[]; message: string }> {
        const text = input.text.trim()
        if (!text) fail('invalid', 'The message is empty.', 'Write the message in text.')
        this.countSend(fromId)
        const address = parseHaqiAddress(input.to)
        if (!address) fail('invalid', `"${input.to}" is not an address.`, 'Use xiaoha, user, parent, session/<id>, employee/<id>, employee/<id>/all, group/<id> or task/<id>.')
        const role = this.role(namespace, fromId)
        const sender = this.host.session(namespace, fromId)
        const senderName = safeText(sender?.title, 40) || fromId.slice(0, 8)

        if (input.kind === 'notify' && address.kind !== 'user') fail('invalid', 'kind=notify goes only to user.', 'Set to=user, or use kind=tell.')
        if (input.kind === 'result' && !input.thread) fail('invalid', 'kind=result needs the thread of the ask.', 'Copy thread= from the message you answer.')

        if (address.kind === 'user') {
            await this.host.push(namespace, { title: `${senderName} 需要你`, body: safeText(text, 180), url: `/sessions/${fromId}` })
            return { thread: input.thread ?? this.newThread(), delivered: ['user'], message: 'The user got a notification. The answer, if any, comes into this session as a new message.' }
        }

        // 小哈 watches everything for the user: short messages only, and status reports wait for its next digest.
        let digestIds: string[] = []
        let outgoing = text
        if (address.kind === 'xiaoha' && role.base !== 'xiaoha') {
            if (text.length > HAQI_XIAOHA_MAX_CHARS) {
                fail('invalid', `The message to 小哈 has ${text.length} characters; the most is ${HAQI_XIAOHA_MAX_CHARS}.`,
                    'Write the conclusion and what the user must do in one short message. Put the details in a report (report_create) and send its link.')
            }
            if (input.kind === 'tell') {
                this.host.notices.add(namespace, { fromSessionId: fromId, fromName: senderName, text })
                return {
                    thread: input.thread ?? this.newThread(),
                    delivered: ['xiaoha'],
                    message: `小哈 reads it with the other waiting reports, within ${HAQI_XIAOHA_DIGEST_MAX_WAIT_MS / 60_000} minutes. If the user must decide now, send kind=ask.`
                }
            }
            const waiting = this.host.notices.pending(namespace)
            const digest = formatNoticeDigest(waiting, this.host.now())
            if (digest) {
                outgoing = `${text}\n\n${digest}`
                digestIds = waiting.map((notice) => notice.id)
            }
        }

        const known = input.thread ? this.threads.get(input.thread) : undefined
        const thread = input.thread ?? this.newThread()
        if (address.kind === 'group') {
            const group = this.host.groups(namespace).find((item) => item.id === address.id && !item.archived)
                ?? fail('not_found', `group/${address.id} does not exist.`, 'Call find with kind=group.')
            if (role.base !== 'xiaoha' && !group.members.some((member) => member.sessionId === fromId)) {
                fail('forbidden', `You are not in group/${address.id}.`, 'Send to a group you are in, or send to employee/<id> of the employee you want to reach.')
            }
            await this.host.say(namespace, group.id, { actorSessionId: fromId, actorName: senderName, text: this.envelope(fromId, senderName, input.kind, thread, null, text) })
            return { thread, delivered: [`group/${group.id}`], message: `Posted on the timeline of group/${group.id}. Only sessions that are @-mentioned there act on it.` }
        }

        const targets = await this.resolveTargets(namespace, fromId, address)
        if (targets.length === 0) fail('offline', `${formatHaqiAddress(address)} has no session that can get the message.`, 'Call find to check the address, or ask the user.')
        const answering = input.kind === 'result' && known && known.from === targets[0] && targets.length === 1
        if (!answering) this.checkAllowed(namespace, role, fromId, address, targets)
        const otherEmployee = this.otherEmployeeOf(namespace, role, address)
        if (otherEmployee) {
            if (sender?.inboundTainted) {
                fail('forbidden', 'This session took in external content, so it cannot message another employee.',
                    'Tell your own main session or the user (to=user), and let them decide.')
            }
            await this.countPair(namespace, role, fromId, senderName, otherEmployee)
        }

        let deadlineAt: number | null = null
        if (input.kind === 'ask') {
            const seconds = Math.min(Math.max((input.deadlineMinutes ?? HAQI_ASK_DEADLINE.defaultSeconds / 60) * 60, 60), HAQI_ASK_DEADLINE.maxSeconds)
            deadlineAt = this.host.now() + seconds * 1000
        }

        const reachable: string[] = []
        for (const target of targets) {
            const live = this.host.session(namespace, target)
            if (live?.active || live?.employeeId) { reachable.push(target); continue }
            const resumed = await this.host.resume(namespace, target)
            if (resumed) reachable.push(resumed)
        }
        if (reachable.length === 0) fail('offline', `${formatHaqiAddress(address)} is offline and did not start again.`, 'Try again later, or ask the user.')

        const groupId = this.deliveryGroup(namespace, role, fromId, reachable)
        const result = await this.host.post(namespace, groupId, {
            actorSessionId: fromId,
            actorName: senderName,
            targetSessionIds: reachable,
            text: this.envelope(fromId, senderName, input.kind, thread, deadlineAt, outgoing)
        })
        if (result.delivered.length === 0) {
            fail('offline', `Not delivered: ${result.failed.map((item) => `${item.sessionId.slice(0, 8)} ${item.error}`).join('; ') || 'no target'}.`, 'Try again later, or ask the user.')
        }
        if (digestIds.length > 0) this.host.notices.markDelivered(digestIds)

        if (input.kind === 'result' && known && !known.answered) {
            known.answered = true
            if (known.timer) clearTimeout(known.timer)
        }
        if (input.kind === 'ask' && deadlineAt !== null) this.watch(namespace, thread, fromId, result.delivered, deadlineAt)

        const failed = result.failed.length ? ` Not delivered to ${result.failed.length}: ${result.failed.map((item) => `${item.sessionId.slice(0, 8)} ${item.error}`).join('; ')}.` : ''
        const wait = input.kind === 'ask' ? ` The answer comes into this session as a new message with thread=${thread}. If no answer comes by ${new Date(deadlineAt!).toISOString()}, HAQI tells you.` : ''
        return { thread, delivered: result.delivered, message: `Delivered to ${result.delivered.map((id) => `session/${id}`).join(', ')} (group/${groupId}).${failed}${wait}` }
    }

    private envelope(fromId: string, fromName: string, kind: HaqiMessageKind, thread: string, deadlineAt: number | null, text: string): string {
        const head = [`${ENVELOPE_MARK} · from=session/${fromId}（${fromName}） · kind=${kind} · thread=${thread}`]
        if (deadlineAt !== null) head.push(`deadline=${new Date(deadlineAt).toISOString()}`)
        const reply = kind === 'ask'
            ? `\n（回复：send，to=session/${fromId}，kind=result，thread=${thread}）`
            : ''
        return `${head.join(' · ')}]\n${text}${reply}`
    }

    private newThread(): string {
        return 't' + randomUUID().replace(/-/g, '').slice(0, 10)
    }

    private countSend(sessionId: string): void {
        const now = this.host.now()
        const recent = (this.sends.get(sessionId) ?? []).filter((at) => at > now - 60_000)
        if (recent.length >= HAQI_SEND_LIMIT_PER_MINUTE) {
            fail('rate_limited', `More than ${HAQI_SEND_LIMIT_PER_MINUTE} messages in one minute.`, 'Wait one minute. Put several points into one message.')
        }
        recent.push(now)
        this.sends.set(sessionId, recent)
    }

    private parentOf(namespace: string, sessionId: string): string | null {
        const spawnedBy = this.host.employeeSession(namespace, sessionId)?.spawnedBy ?? null
        if (spawnedBy?.startsWith('task:')) {
            const task = this.host.groups(namespace).find((group) => group.id === spawnedBy.slice(5) && group.kind === 'task')
            return task?.leadSessionId ?? null
        }
        if (spawnedBy) return spawnedBy
        const task = this.host.groups(namespace).find((group) => group.kind === 'task' && !group.archived && group.leadSessionId !== sessionId
            && group.members.some((member) => member.sessionId === sessionId))
        return task?.leadSessionId ?? null
    }

    private async resolveTargets(namespace: string, fromId: string, address: HaqiAddress): Promise<string[]> {
        switch (address.kind) {
            case 'xiaoha': {
                const brain = this.host.brainEmployeeId() ?? fail('not_found', '小哈 is not set on this hub.', 'Send to user instead.')
                if (this.role(namespace, fromId).base === 'xiaoha') fail('invalid', 'You are 小哈.', 'Send to a session, an employee or the user.')
                return [await this.host.wakeEmployee(namespace, brain)]
            }
            case 'parent': {
                const parent = this.parentOf(namespace, fromId)
                    ?? fail('not_found', 'No session started you.', 'Send to user, or to employee/<id> of your own employee.')
                return [parent]
            }
            case 'session':
                if (address.id === fromId) fail('invalid', 'You cannot send to yourself.', 'Send to another address.')
                if (!this.host.session(namespace, address.id)) fail('not_found', `session/${address.id} does not exist.`, 'Call find with kind=session.')
                return [address.id]
            case 'employee': {
                const employee = this.host.employees(namespace).find((item) => item.id === address.id)
                    ?? fail('not_found', `employee/${address.id} does not exist.`, 'Call find with kind=employee.')
                if (!address.all) {
                    if (employee.mainSessionId === fromId) fail('invalid', 'You are the main session of this employee.', 'Send to one of its sessions, or to employee/<id>/all.')
                    return [await this.host.wakeEmployee(namespace, employee.id)]
                }
                return this.host.sessions(namespace)
                    .filter((session) => session.employeeId === employee.id && session.active && !session.archived && session.id !== fromId)
                    .map((session) => session.id)
            }
            case 'task': {
                const task = this.host.groups(namespace).find((group) => group.id === address.id && group.kind === 'task')
                    ?? fail('not_found', `task/${address.id} does not exist.`, 'Call find with kind=task.')
                const lead = task.leadSessionId ?? fail('offline', `task/${address.id} has no lead session.`, 'Send to user.')
                if (lead === fromId) fail('invalid', 'You are the lead of this task.', 'Send to a session of the task.')
                return [lead]
            }
            default:
                return []
        }
    }

    /**
     * 小哈 can send anywhere. Every session can reach 小哈, its parent and the main session of any employee
     * (employee/<id>). Other targets: only the session's groups and tasks, its own employee and its own clones.
     */
    private checkAllowed(namespace: string, role: ResolvedRole, fromId: string, address: HaqiAddress, targets: string[]): void {
        if (role.base === 'xiaoha' || address.kind === 'xiaoha' || address.kind === 'parent') return
        if (address.kind === 'employee' && !address.all) return
        // The shared HAQI group holds everyone who ever used send; being in it gives no right to reach the others.
        const groups = this.host.groups(namespace).filter((group) => !group.archived && !(group.name === PROTOCOL_GROUP_NAME && !group.employeeId))
        const shares = (target: string) => groups.some((group) =>
            [group.leadSessionId, ...group.members.map((member) => member.sessionId)].includes(fromId)
            && [group.leadSessionId, ...group.members.map((member) => member.sessionId)].includes(target))
        const sameEmployee = (target: string) => {
            if (!role.employeeId) return false
            const session = this.host.session(namespace, target)
            return (session?.employeeId ?? this.host.employeeSession(namespace, target)?.employeeId ?? null) === role.employeeId
        }
        const childOf = (target: string) => this.parentOf(namespace, target) === fromId
        const blocked = targets.filter((target) => !(sameEmployee(target) || shares(target) || childOf(target)))
        if (blocked.length > 0) {
            fail('forbidden', `You cannot send to ${formatHaqiAddress(address)}.`,
                'To reach another employee, send to employee/<id>: it goes to the main session of that employee. You can also send to parent, user, a group you are in, or a session of your own employee.')
        }
    }

    /** The group whose timeline shows the message: the target's employee work group, a group or task both are in, or one HAQI group. */
    /**
     * Where the message goes on a timeline: the work group of the target's employee, else a group both are in, else
     * the shared HAQI group. The targets join it. The sender joins too, except a session of another employee in that
     * employee's work group: it delivers there but does not become a member, so it cannot reach that employee's clones.
     */
    private deliveryGroup(namespace: string, role: ResolvedRole, fromId: string, targets: string[]): string {
        const groups = this.host.groups(namespace).filter((group) => !group.archived)
        const target = this.host.session(namespace, targets[0]!)
        const employeeId = target?.employeeId ?? this.host.employeeSession(namespace, targets[0]!)?.employeeId ?? null
        let groupId = employeeId ? groups.find((group) => group.kind === 'chat' && group.employeeId === employeeId)?.id : undefined
        const guest = Boolean(groupId) && role.base !== 'xiaoha' && role.employeeId !== employeeId
        if (!groupId) {
            groupId = groups
                .filter((group) => [fromId, ...targets].every((id) => group.members.some((member) => member.sessionId === id)))
                .sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id
        }
        if (!groupId) {
            groupId = groups.find((group) => group.kind === 'chat' && group.name === PROTOCOL_GROUP_NAME && !group.employeeId)?.id
                ?? this.host.createGroup(namespace, PROTOCOL_GROUP_NAME, '会话之间经 HAQI 协议（send）互发的消息都在这里，你能看到每一条。')
        }
        const members = new Set(this.host.groups(namespace).find((group) => group.id === groupId)?.members.map((member) => member.sessionId) ?? [])
        for (const id of guest ? targets : [fromId, ...targets]) {
            if (!members.has(id)) this.host.addMember(namespace, groupId, id)
        }
        return groupId
    }

    /** The employee an employee/<id> message goes to, when it is not the sender's own employee; null otherwise. */
    private otherEmployeeOf(namespace: string, role: ResolvedRole, address: HaqiAddress): string | null {
        if (role.base === 'xiaoha' || address.kind !== 'employee') return null
        return address.id === role.employeeId ? null : address.id
    }

    /** At most HAQI_PAIR_LIMIT_PER_HOUR messages per sender → employee per hour; the first refusal in an hour tells 小哈. */
    private async countPair(namespace: string, role: ResolvedRole, fromId: string, senderName: string, employeeId: string): Promise<void> {
        const now = this.host.now()
        const key = `${namespace}:${role.employeeId ?? fromId}->${employeeId}`
        const recent = (this.pairSends.get(key) ?? []).filter((at) => at > now - 3_600_000)
        if (recent.length >= HAQI_PAIR_LIMIT_PER_HOUR) {
            this.pairSends.set(key, recent)
            const noticedAt = this.pairNoticed.get(key)
            if (noticedAt === undefined || noticedAt <= now - 3_600_000) {
                this.pairNoticed.set(key, now)
                const target = this.host.employees(namespace).find((item) => item.id === employeeId)?.name ?? employeeId
                this.host.notices.add(namespace, {
                    fromSessionId: fromId,
                    fromName: 'HAQI',
                    text: `${senderName} 一小时内给 ${target} 发了 ${recent.length} 条消息，已暂停，可能在来回循环。`
                })
            }
            fail('rate_limited', `More than ${HAQI_PAIR_LIMIT_PER_HOUR} messages to employee/${employeeId} in one hour.`,
                'Stop the back-and-forth. Put the open points into one report and tell the user, or wait one hour.')
        }
        recent.push(now)
        this.pairSends.set(key, recent)
    }

    /** Sends the digest to 小哈 for every account whose oldest waiting report waited too long. */
    async flushNotices(): Promise<number> {
        this.host.notices.prune?.()
        const brain = this.host.brainEmployeeId()
        if (!brain) return 0
        let sent = 0
        for (const namespace of this.host.notices.namespacesWaitingSince(this.host.now() - HAQI_XIAOHA_DIGEST_MAX_WAIT_MS)) {
            const waiting = this.host.notices.pending(namespace)
            const digest = formatNoticeDigest(waiting, this.host.now())
            if (!digest) continue
            const sessionId = await this.host.wakeEmployee(namespace, brain)
            if (await this.host.sendDirect(sessionId, digest)) {
                this.host.notices.markDelivered(waiting.map((notice) => notice.id))
                sent += 1
            }
        }
        return sent
    }

    /** Checks the waiting reports every few minutes. The timer does not keep the process alive. */
    stopNoticeSweep(): void {
        if (this.noticeSweep) clearInterval(this.noticeSweep)
        this.noticeSweep = null
    }

    startNoticeSweep(intervalMs = 5 * 60 * 1000): void {
        if (this.noticeSweep) return
        this.noticeSweep = setInterval(() => {
            void this.flushNotices().catch((error: unknown) => console.warn('[Protocol] 小哈 digest failed', error))
        }, intervalMs)
        this.noticeSweep.unref?.()
    }

    private watch(namespace: string, thread: string, from: string, to: string[], deadlineAt: number): void {
        const entry: Thread = { namespace, from, to, deadlineAt, answered: false, timer: null }
        const wait = Math.max(deadlineAt - this.host.now(), 0)
        entry.timer = setTimeout(() => {
            void this.expire(thread).catch((error: unknown) => console.warn('[Protocol] deadline notice failed', error))
        }, wait)
        entry.timer.unref?.()
        this.threads.set(thread, entry)
    }

    /** Runs at an ask's deadline: when no result came, the sender hears it. Public for tests. */
    async expire(thread: string): Promise<boolean> {
        const entry = this.threads.get(thread)
        if (!entry) return false
        this.threads.delete(thread)
        if (entry.answered) return false
        const text = `${ENVELOPE_MARK} · from=hub · kind=tell · thread=${thread}]\nNo answer to your ask (thread=${thread}) came before the deadline (code: timeout). Ask again with more time, or tell the user.`
        return await this.host.sendDirect(entry.from, text)
    }

    /** For tests: the threads that wait for an answer. */
    openThreads(): string[] {
        return [...this.threads.entries()].filter(([, entry]) => !entry.answered).map(([id]) => id)
    }
}
