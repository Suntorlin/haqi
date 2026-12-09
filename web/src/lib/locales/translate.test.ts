import { describe, expect, it } from 'vitest'
import { en, zhCN } from '@/lib/locales'
import { translateFrom } from '@/lib/locales/translate'

const english: Record<string, string> = en
const chinese: Record<string, string> = zhCN

describe('translateFrom', () => {
    it('uses the ".one" English text when n is 1', () => {
        expect(translateFrom([english], 'tool.questionOverlay.pendingPill', { n: 1 })).toBe('1 question waiting')
        expect(translateFrom([english], 'tool.questionOverlay.pendingPill', { n: 2 })).toBe('2 questions waiting')
        expect(translateFrom([english], 'tool.questionOverlay.inlinePending', { n: 2 })).toBe('2 questions waiting')
    })

    it('keeps Chinese text when only English has a ".one" entry', () => {
        expect(translateFrom([chinese, english], 'tool.questionOverlay.pendingPill', { n: 1 })).toBe('1 个问题待回答')
    })

    it('every English ".one" entry has a base entry', () => {
        for (const key of Object.keys(english)) {
            if (key.endsWith('.one')) expect(english[key.slice(0, -4)], key).toBeDefined()
        }
    })
})
