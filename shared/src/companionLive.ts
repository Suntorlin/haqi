// No URL, record, free-form command, proposed identifier or tool arguments are exposed.
export const companionLiveSetup = {
    model: 'models/gemini-4-live',
    generationConfig: {
        responseModalities: ['AUDIO'],
        thinkingConfig: { thinkingLevel: 'HIGH' },
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } }
    },
    systemInstruction: { parts: [{ text:
        '你是小哈。说简洁自然的普通话，默认一句话，用户要细节再展开。听到改口以最后一句为准。' +
        '涉及 HAQI、Mate、工作记录、会话、任务、数字员工、定时、设备或操作都调用 ask_haqi。' +
        '只有本机工作区能显示并朗读结果。不要复述工作内容、猜测状态、代为确认或宣称成功。' +
        '收到 handled_locally 后不要说话。闲聊和知识问题用自己的话直接回答。'
    }] },
    outputAudioTranscription: {},
    realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
    tools: [{ functionDeclarations: [{
        name: 'ask_haqi', behavior: 'NON_BLOCKING',
        description: 'Hand the current spoken request to the authenticated HAQI session. The device displays the result.'
    }] }]
} as const

// Only the browser's local controller can switch to work. The trial model
// has no authority and does not receive tool declarations or receipts.
export const companionTrialSetup = {
    model: companionLiveSetup.model,
    generationConfig: {
        ...companionLiveSetup.generationConfig,
        thinkingConfig: { thinkingLevel: 'LOW' }
    },
    systemInstruction: { parts: [{ text:
        '你是小哈。用自然的普通话接着聊，先直接回答。能用一句说清就说一句，问原因或后果时，接着上个话题解释清楚。' +
        '听到改口以最后一句为准。只问结果就说结果，不讲推导。对方不满意就换个思路。不用客套话代替回答，不念思考过程。' +
        '工作查询由本机的 HAQI 处理。遇到工作问题只提示切到 HAQI，不猜测记录、权限或执行结果。'
    }] },
    outputAudioTranscription: {},
    realtimeInputConfig: companionLiveSetup.realtimeInputConfig
} as const

// Explicitly isolated live audio has no tools, no local recognizer and no
// background reasoning. The checked room keeps its normal reasoning level.
export const companionRealtimeSetup = {
    ...companionTrialSetup,
    generationConfig: {
        ...companionTrialSetup.generationConfig,
        thinkingConfig: { thinkingLevel: 'MINIMAL' }
    }
} as const

/** A constrained Live connection must use the same setup at token issuance
 * and on the socket. A partial grant can leave automatic voice detection
 * enabled, so a response can arrive before the local turn is committed. */
export function companionLiveGrant(
    setup: typeof companionLiveSetup | typeof companionTrialSetup | typeof companionRealtimeSetup, now = Date.now()
) {
    return {
        uses: 1,
        expireTime: new Date(now + 600_000).toISOString(),
        newSessionExpireTime: new Date(now + 60_000).toISOString(),
        bidiGenerateContentSetup: setup
    }
}
