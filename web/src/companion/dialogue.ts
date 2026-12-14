/** The dialogue layer has no network, microphone, employee tools or approval port. */
export type Scope = { kind: 'overview' } | { kind: 'tasks' } | { kind: 'session' | 'task'; id: string }
export type Fact = {
    key: string
    target?: Scope
    kind: 'task' | 'session' | 'check' | 'choice' | 'permission' | 'question' | 'todo' | 'review' | 'note'
    label: string
    evidence: string
    result?: 'pass' | 'fail' | 'unknown' | 'busy' | 'idle'
    count?: number
}
export type Snapshot = {
    key: string
    title: string
    kind: Scope['kind']
    phase: string
    facts: Fact[]
    checked: number
    offline?: boolean
}
export type Focus = 'progress' | 'actions' | 'checks' | 'running' | 'clarify'
export type Answer = {
    text: string
    focus: Focus
    evidence: Fact[]
    selected?: string
    expand?: boolean
}
export type Context = { key: string; focus: Focus; selected?: string; order?: string[] }
export const FRESH_MS = 30_000
export function keyFor(scope: Scope): string {
    return 'id' in scope ? scope.kind + ':' + scope.id : scope.kind
}

export function normalizeSpeech(raw: string) {
    // Only correct the homophone in a session-count question, never in arbitrary user text.
    return raw.trim().replace(/(几个|多少个?|哪些|在线的?)绘画(?=在|正在|还|等|需要|在线|[？?，。]|$)/g, '$1会话')
}

export function localReply(question: string): string | undefined {
    const q = question.replace(/[，。？！,?!\s]/g, '')
    if (/^(停|停止|暂停|等等|停一下|先别说了|别讲了|安静)$/.test(q)) return ''
    if (/^(好[的啊]?|嗯+|可以|同意|行|通过|你看着办|确认|批准|发吧|发布|上线)$|替我|帮我(?!看|查|说)|批准|允许|代选|取消任务|直接发|执行命令|删除|发消息|提醒我|通知我|帮忙发/.test(q)) {
        return '我只查进度，没有执行操作。需要处理时，请回到原页面。'
    }
    if (/昨天|上周|前天|历史/.test(q)) return '我只能核对现在的状态，不能确认过去的进度。'
    return undefined
}

const names: Record<Fact['kind'], string> = {
    task: '任务', session: '会话', check: '验收项', choice: '决策', permission: '权限提示', question: '问题',
    todo: '待办', review: '验收请求', note: '说明'
}
export type Topic = { scope: Scope; checked: number; rows: Pick<Fact, 'key' | 'target'>[]; context: Context }

function ordinal(q: string) {
    const number = /第([一二三四五六七八九十]|\d+)(?:个|条|项|位)/.exec(q)?.[1]
    return number ? Number(number) || '一二三四五六七八九十'.indexOf(number) + 1 : undefined
}

/** Only the overview entry may move between work items. Resolve a spoken number against
 * the list the person actually saw, never a re-sorted response or a guessed ID. */
export function route(home: Scope, previous: Topic | null, question: string, now: number): {
    scope: Scope; prompt: string; context: Context | null
} {
    const q = question.replace(/[，。？！,?!\s]/g, '')
    const valid = previous && previous.checked <= now && now - previous.checked < FRESH_MS
    const prior = valid ? previous : null
    const index = ordinal(q)
    const result = (scope: Scope, prompt = question) => ({
        scope, prompt, context: prior?.context.key === keyFor(scope) ? prior.context : null
    })
    if (index !== undefined && (!prior || !prior.rows[index - 1])) return result(home, '不是这个')
    if (home.kind !== 'overview') return result(home)
    if (/回到会话列表|全部会话|会话概览/.test(q)) return result(home, '现在怎么样')
    if (/哪些会话|多少个?会话|会话在/.test(q)) return result(home)
    const selected = index && prior?.rows[index - 1]?.target
    if (selected) return result(selected, /验收|核对/.test(q) ? '验收结果' : /待办|处理|决定/.test(q) ? '要我做什么' : '现在怎么样')
    if (/任务列表|所有任务|有哪些任务|哪些任务|多少(个|项)?任务|几个任务|任务概览|进行中的任务|我问的是任务/.test(q) || (!prior?.scope || prior.scope.kind !== 'task') && /任务进度|任务怎么样|看看任务/.test(q)) {
        return result({ kind: 'tasks' }, '任务列表')
    }
    if (prior?.scope.kind === 'tasks' && /^任务/.test(q)) return result({ kind: 'tasks' }, '任务列表')
    return result(prior?.scope ?? home)
}

export function answer(snapshot: Snapshot, question: string, previous: Context | null, now: number): Answer {
    const { facts, kind, key, phase } = snapshot
    const q = normalizeSpeech(question).replace(/[，。？！,?!\s]/g, '')
    const prior = previous?.key === key ? previous : null
    const fresh = now >= snapshot.checked && now - snapshot.checked < FRESH_MS
    const local = localReply(q)
    if (local !== undefined) return { text: local, focus: prior?.focus ?? 'progress', selected: prior?.selected, evidence: [] }
    if (!fresh) return { text: '状态已过期，请重新问一次。', focus: 'progress', evidence: [] }
    const follow = /为什么|为啥|依据|证据|原因|详情|哪些|哪几个|哪个|哪一个|展开|然后呢|那个呢|具体|谁在/.test(q)
    const correction = /不是这个|不对|错了|我问的是|我说的是|换一个|不是.+是/.test(q.replace(/是不是/g, ''))
    const target = q.split(/我问的是|我说的是|我要看|而是|不是这个|改看/).at(-1) ?? ''
    const wantsActions = /待确认|等着我|我该干什么|要我|等我|需要我|我.{0,4}(做|处理|决定)|下一步|决策|授权|审批|待处理|待回答/.test(target)
    const wantsRunning = /在工作|在跑|在忙|在思考|正在运行|几个会话|哪些会话|多少个?会话|在线/.test(target)
    const wantsChecks = /验收|检查|复核|能发|能不能发|上线|发布|能用|能不能用|可以用|失败|没过/.test(target)
    const whole = /总体|全部|整个|回到进度|重新概览/.test(q)
    let focus: Focus = whole ? 'progress' : wantsActions ? 'actions' : wantsRunning ? 'running'
        : wantsChecks ? 'checks' : correction ? 'clarify' : follow && prior ? prior.focus : 'progress'
    const clarification: Answer = {
        text: kind === 'overview' ? '你想听正在工作的会话，还是等你处理的请求？'
            : kind === 'task' ? '你想问验收结果，还是需要你做的决定？' : '你想听会话进度，还是等你处理的请求？',
        focus: 'clarify', evidence: []
    }
    const match = ordinal(target)
    if (match && prior && !whole && !wantsActions && !wantsChecks && !wantsRunning) focus = prior.focus
    if (kind === 'tasks') {
        if (wantsChecks || wantsActions || correction) {
            return { focus: 'progress', text: '请说第几项，我再核对这项任务的详情。', evidence: facts, expand: true }
        }
        return { focus: 'progress', text: phase + (facts.length ? '可以说第几项，继续问进度。' : ''), evidence: facts, expand: true }
    }
    if (focus === 'clarify' || (previous && !prior && follow)) return clarification
    if (!follow && !match && !whole && !wantsChecks && !wantsActions && !wantsRunning &&
        !/进度|怎么样|怎样|如何|情况|状态|汇报|做什么|干什么|忙什么|做完|好了|好没|完成|卡在|到哪|概览|有什么|怎么样了|干嘛|做了什么|进展|继续/.test(q)) {
        return clarification
    }
    const actions = facts.filter(f => ['choice', 'question', 'permission', 'review'].includes(f.kind))
    const checks = facts.filter(f => f.kind === 'check')
    const running = facts.filter(f => f.kind === 'session' && f.result === 'busy')
    const failed = checks.filter(f => f.result === 'fail')
    const unknown = checks.filter(f => f.result === 'unknown')
    const passed = checks.length - failed.length - unknown.length
    const totals = (rows: Fact[]) => rows.reduce((sum, item) => sum + (item.count ?? 1), 0)
    const needs = (['choice', 'question', 'permission', 'review'] as const).flatMap(type => {
        const n = totals(actions.filter(f => f.kind === type))
        return n ? [n + ' 项' + names[type]] : []
    })
    const actionText = needs.length ? '有 ' + needs.join('，') + '需要你查看。' : ''
    const checkText = checks.length
        ? [failed.length && failed.length + ' 项未通过', unknown.length && unknown.length + ' 项未核实',
            passed && passed + ' 项通过'].filter(Boolean).join('，') + '。'
        : '还没有验收记录。'
    let evidence = facts
    let text = phase + actionText
    if (kind === 'task' && checks.length) text += checkText
    if (kind === 'session' && /做完|完成|好了吗|好了没/.test(q)) text = '还不能确认是否完成。' + text
    if (focus === 'actions') {
        text = actionText || (snapshot.offline ? phase : '在当前范围里，没有发现等你处理的请求。')
        evidence = actions
    } else if (focus === 'running') {
        evidence = kind === 'overview' ? running : facts.filter(f => f.kind === 'todo' || f.kind === 'session')
        text = phase
    } else if (focus === 'checks') {
        evidence = [...failed, ...unknown, ...checks.filter(f => f.result === 'pass')]
        text = kind === 'task' ? checkText : '会话状态不能证明已完成验收。'
        if (/能发|能不能发|上线|发布|能用|能不能用|可以用/.test(q)) text = '现在还不能确认。' + text
        if (kind !== 'task') evidence = facts.filter(f => f.kind === 'todo')
    } else if (kind === 'overview') {
        evidence = [...actions, ...running]
    }
    const picked = match && prior?.order ? prior.order[match - 1] : undefined
    const selected = match ? (picked ? facts.find(f => f.key === picked) : evidence[match - 1]) : follow && prior?.focus === focus && !correction && prior.selected
        ? evidence.find(f => f.key === prior.selected) : undefined
    if (match || (follow && prior?.focus === focus && prior.selected && !correction)) {
        if (!selected) return { text: '这项找不到了，请重新查看清单。', evidence, focus, expand: true }
        const state = selected.result === 'fail' ? '未通过' : selected.result === 'pass' ? '已通过'
            : selected.result === 'unknown' ? '还没核实' : selected.result === 'busy' ? '正在工作' : '请在屏幕上核对'
        return { text: '这项' + names[selected.kind] + state + '。', evidence: [selected], focus, selected: selected.key, expand: true }
    }
    if (follow) {
        if (kind === 'session' && (focus === 'progress' || focus === 'running')) {
            const todos = facts.filter(f => f.kind === 'todo')
            text = snapshot.offline ? '这个会话不在线，不能核实当前工作。'
                : todos.length ? '我核对了会话状态和它的待办清单。' + phase
                : '我只能看到会话状态，没有待办清单，不能判断任务是否完成。'
        }
        if (focus === 'progress' && kind === 'task' && (failed.length || unknown.length)) {
            text = '按当前验收清单，' + checkText
            evidence = [...failed, ...unknown]
        }
        if (evidence.length) text += '详情已列在屏幕上。'
    }
    return { text, focus, evidence, expand: follow || focus === 'actions' }
}

export type Turn = { subject?: string; question: string; answer: Answer; checked?: number }

/** Single entry point for voice and text. The caller owns the frame per window.
 * A read returns data only; neither the source nor the text can dispatch commands. */
export async function converse(
    home: Scope,
    previous: Topic | null,
    question: string,
    read: (scope: Scope) => Promise<Snapshot>,
    signal: AbortSignal,
    clock = Date.now
): Promise<{ turn: Turn | null; topic: Topic | null }> {
    signal.throwIfAborted()
    const local = localReply(question)
    if (local !== undefined) {
        return {
            turn: local ? { question, answer: { text: local, focus: 'progress', evidence: [] } } : null,
            topic: previous
        }
    }
    const next = route(home, previous, question, clock())
    const snapshot = await read(next.scope)
    signal.throwIfAborted()
    if (snapshot.key !== keyFor(next.scope) || snapshot.kind !== next.scope.kind) throw Error('Source mismatch')
    const reply = answer(snapshot, next.prompt, next.context, clock())
    const rows = reply.evidence.map(({ key, target }) => ({ key, target }))
    return {
        turn: { subject: snapshot.title, question, answer: reply, checked: snapshot.checked },
        topic: {
            scope: next.scope, checked: snapshot.checked, rows,
            context: { key: snapshot.key, focus: reply.focus, selected: reply.selected, order: rows.map(f => f.key) }
        }
    }
}
