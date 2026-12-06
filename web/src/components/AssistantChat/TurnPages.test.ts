import { describe, expect, it } from 'vitest'

import { dotWindow, reportTokensOf, splitQuestion } from './TurnPages'

describe('reportTokensOf', () => {
    it('finds every report a reply names, once each, in order', () => {
        const reply = [
            '原型：https://mate.suntorai.com/share/r/hL5c2jyXJvCdWVg04-7ggRkzKcwDxCyF',
            '说明：https://mate.suntorai.com/share/r/b0E64O-k7VJfjGX4zflK59aYvTzI09PV',
            '再说一次原型 https://mate.suntorai.com/share/r/hL5c2jyXJvCdWVg04-7ggRkzKcwDxCyF'
        ].join('\n')
        expect(reportTokensOf(reply)).toEqual(['hL5c2jyXJvCdWVg04-7ggRkzKcwDxCyF', 'b0E64O-k7VJfjGX4zflK59aYvTzI09PV'])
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

describe('dotWindow', () => {
    it('draws every dot for a short session', () => {
        expect(dotWindow(5, 4)).toEqual({ start: 0, end: 5 })
    })
    it('keeps nine dots around the current turn for a long one', () => {
        expect(dotWindow(40, 20)).toEqual({ start: 16, end: 25 })
        expect(dotWindow(40, 0)).toEqual({ start: 0, end: 9 })
        expect(dotWindow(40, 39)).toEqual({ start: 31, end: 40 })
    })
})
