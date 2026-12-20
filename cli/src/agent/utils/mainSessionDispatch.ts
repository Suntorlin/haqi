import type { MessageRouteContext } from '@/api/types'
import type { MessageQueueItem, MessageQueueMerger } from '@/utils/MessageQueue2'

/**
 * The main session of a digital employee only talks with the user and hands out the work. It does not write files,
 * run commands or start subagents: a long turn would keep the user and the results of its clones waiting.
 */
export const MAIN_SESSION_DISALLOWED_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'Agent', 'Task'] as const

/**
 * True when the runner started this process as the main session of a digital employee that only hands out work.
 * The hub sets HAPI_EMPLOYEE_DISPATCH_ONLY for every main session except the 小哈 brain.
 */
export function isEmployeeMainSession(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.HAPI_EMPLOYEE_ROLE?.trim() === 'main' && env.HAPI_EMPLOYEE_DISPATCH_ONLY?.trim() === '1'
}

/**
 * Put before the first user message of a dispatch-only main session, once per process. A resumed session has old
 * turns in which it worked itself; this line keeps the dispatcher rule in front of them.
 */
export const DISPATCH_REMINDER = '[HAQI 提醒] 你是只分发的主会话：要跑命令、调接口、改文件、做长时间查找的活，直接用 mcp__haqi__spawn 交给分身（小活给 key="resident" 的常驻分身），不用先问用户，也不要说自己做不了。'

/** The disallowed tools of a turn: the list of the message or the mode, plus the main-session list when it applies. */
export function withMainSessionDisallowedTools(tools: string[] | undefined, mainSession: boolean): string[] | undefined {
    if (!mainSession) return tools
    return [...new Set([...(tools ?? []), ...MAIN_SESSION_DISALLOWED_TOOLS])]
}

type RoutedMode = { routeContext?: MessageRouteContext }

function routeTaskIds(route: MessageRouteContext | undefined): string[] {
    if (!route) return []
    return [...(route.mergedTaskIds ?? []), ...(route.taskId ? [route.taskId] : [])]
}

/**
 * Group messages that queue up while the main session is busy (results of clones, task notices) go into one turn
 * when they come from the same group and need the same mode. The turn carries the route of the last message and the
 * group tasks of all of them, so the hub marks every one of them done.
 */
export function createGroupMessageMerger<T extends RoutedMode>(modeHasher: (mode: T) => string): MessageQueueMerger<T> {
    return {
        key: (item: MessageQueueItem<T>) => {
            const groupId = item.mode.routeContext?.groupId
            if (!groupId || !item.deferUserMessageUntilDequeue) return null
            return `${groupId}|${modeHasher({ ...item.mode, routeContext: undefined })}`
        },
        combine: (items: MessageQueueItem<T>[]) => {
            const last = items[items.length - 1]
            const taskIds = [...new Set(items.flatMap((item) => routeTaskIds(item.mode.routeContext)))]
            const route = last.mode.routeContext
            const mode: T = {
                ...last.mode,
                routeContext: route ? { ...route, ...(taskIds.length > 0 ? { mergedTaskIds: taskIds } : {}) } : route
            }
            const message = [
                `[HAQI 合并消息] 你忙的时候排进来 ${items.length} 条群消息。一起读完，一轮处理：要回的逐条回，要告诉用户的合成一段说。`,
                ...items.map((item, index) => `--- 第 ${index + 1} 条 ---\n${item.message}`)
            ].join('\n\n')
            return { message, mode }
        }
    }
}
