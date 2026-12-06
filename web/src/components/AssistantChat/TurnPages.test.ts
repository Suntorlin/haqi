import { describe, expect, it } from 'vitest'

import { reportTokensOf, splitQuestion } from './TurnPages'

describe('reportTokensOf', () => {
    it('finds every report a reply names, once each, in order', () => {
        const reply = [
            '原型：https://haqi.example.com/share/r/protoTokenAAAAAAAAAAAAAAAAAAAAAA',
            '说明：https://haqi.example.com/share/r/notesTokenBBBBBBBBBBBBBBBBBBBBBB',
            '再说一次原型 https://haqi.example.com/share/r/protoTokenAAAAAAAAAAAAAAAAAAAAAA'
        ].join('\n')
        expect(reportTokensOf(reply)).toEqual(['protoTokenAAAAAAAAAAAAAAAAAAAAAA', 'notesTokenBBBBBBBBBBBBBBBBBBBBBB'])
    })

    it('returns nothing for a reply without a report', () => {
        expect(reportTokensOf('没有链接')).toEqual([])
        expect(reportTokensOf(null)).toEqual([])
    })
})

describe('splitQuestion', () => {
    it('turns attached file paths into a count', () => {
        expect(splitQuestion('@/var/folders/a/IMG_1.jpg\n这个移动端不够好')).toEqual({ text: '这个移动端不够好', files: 1 })
        expect(splitQuestion('只有文字')).toEqual({ text: '只有文字', files: 0 })
    })
})
