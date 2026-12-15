/** Public view of one turn. No backend URL, role, tool payload, session transcript or auth is model input. */
export const companionTitles = {
    sessions: '会话', tasks: '任务', people: '数字员工', schedules: '定时任务',
    groups: '群聊', machines: '在线机器', memory: '记忆', files: '文件与代码', reviews: '代码复核',
    queue: '队列与用量', gallery: '作品与报告', accounts: '账号与凭据', settings: '设置与权限',
    voice: '语音与对话', device: '机器人'
} as const
export type CompanionArea = keyof typeof companionTitles
export type CompanionContext = {
    /** An opaque, short-lived reference to a list or proposal from this login. Never a row number alone. */
    cursor?: string
    sessionId?: string
    timezone?: string
}
export type CompanionOutcome = 'catalog' | 'read' | 'clarify' | 'draft' | 'confirm' | 'verified' | 'unknown' | 'blocked' | 'failed'
export type CompanionReceipt = {
    callId: string
    source?: 'HAQI' | 'Mate'
    at: number
    area: CompanionArea | 'index'
    title: string
    operation: string
    outcome: CompanionOutcome
    via: 'index' | 'shortcut' | 'model'
    rows: { label: string; detail: string }[]
    cursor?: string
    confirmation?: string
}
export type CompanionReply = { text: string; receipt?: CompanionReceipt }
export type CompanionDecision = { confirmation: string; decision: 'apply' | 'cancel' }

/** Fast topic lookup is not permission to call anything. The Hub still chooses the menu,
 * validates the model's selection and resolves the object using the authenticated workspace. */
export function companionArea(text: string): CompanionArea | 'index' | undefined {
    const q = text.replace(/[\s，。！、？,?!：:]/g, '').toLowerCase()
    if (/^(?:小哈)?(?:你)?(?:现在)?(?:有什么能力|有哪些能力|有什么功能|会干什么|能做什么|能干什么)(?:呀|呢|啊)?$/.test(q)) return 'index'
    if (/你(都|现在|到底|究竟)?(可以|会|能|能帮我|能帮忙)做(些|点)?什么|你(都|现在)?(有什么|有哪些)(能力|功能|权限)|能力(目录|清单|列表)|你会什么|你能干(什么|啥)|让你干活|你能(帮我)?干嘛|能接管|能管理哪些|有什么权限|你能操作什么|你的(能力|权限)|^帮助$/.test(q)) return 'index'
    if (/^(?:你|小哈|能否|可以|你现在).{0,8}(?:能|可以|会|有权限)/.test(q) &&
        [/会话|session/, /任务/, /员工/, /定时/].filter(hint => hint.test(q)).length >= 2 && !/定时任务/.test(q)) return 'index'
    if (/^(?:等一下|麻烦|帮我|请|给我|请你|小哈|先|再|我想)*(?:(?:新建|起草|创建|建立|发起|加|建|开)(?:一个|一项|个|条)?(?:新)?(?:任务|工单|待办)|(?:安排|分配|派).{0,5}活儿?)/.test(q)) return 'tasks'
    if (/机械臂|机械手|实体机器人|实体小哈|物理设备|挥挥手|挥个手|点点头/.test(q)) return 'device'
    if (/登录账户|账号凭据|凭据|切换账号|账户组|密钥|密码管理/.test(q)) return 'accounts'
    if (/权限设置|配置模型|修改权限|审批权限|批准权限|打开设置|修改设置|实验设置|切换模型|推送设置|报告域名/.test(q)) return 'settings'
    if (/管理记忆|查找记忆|搜索记忆|读取记忆|记忆库|记忆列表|合并记忆|删除记忆|编辑记忆|导入记忆/.test(q)) return 'memory'
    if (/上传文件|下载文件|读取?文件|终端|代码差异|版本差异|执行命令|文件目录|代码变更/.test(q)) return 'files'
    if (/队列|用量统计|用量概览|剩余用量/.test(q)) return 'queue'
    if (/代码审查|代码复核|检视轮次|审查循环|复核轮次/.test(q)) return 'reviews'
    if (/打开麦克风|关闭麦克风|替我开麦|自动开麦|开启连续对话|打开语音插话/.test(q)) return 'voice'
    if (/定时|排程|计划任务|日程|周一到周五|上一条改成|每天|每日|每周|工作日|闹钟|定期|schedule/.test(q)) return 'schedules'
    if (/员工|雇员|同事|团队成员|助理|歇一歇|休息一下|恢复工作|暂停工作|谁在上班|谁在值班|在岗|休假|上班|下班|employee/.test(q)) return 'people'
    if (/会议群|群聊|群组|工作群|有几个群|有哪些群/.test(q)) return 'groups'
    if (/作品集|作品库|画廊|我的作品|报告列表/.test(q)) return 'gallery'
    if (/机器列表|在线机器|几台(机器|电脑)|哪些机器|机器在线|运行器/.test(q)) return 'machines'
    if (/读.{0,6}(会话|对话|回复|消息)|session|会话.{0,10}(说了|原文|消息|内容|回复|在说)|最后.{0,5}(回答|回复|消息)|会话列表$/.test(q) && !/回到会话列表/.test(q)) return 'sessions'
    if (/(建|开|加|增|创建|起草|新建|安排|分配|发起|派|布置|立|记录|记|登记|修改|撤销|取消|删除|编辑|生成).{0,9}(任务|工单)|任务.{0,6}(创建|新增|建一|起草|安排|派发)|^(给我|帮我|请)?(建|开|加|新建)(个|一个)?待办/.test(q)) return 'tasks'
    return undefined
}
