import { afterEach, describe, expect, it } from 'vitest'
import { meSubpageOf, readLastMeSubpage, writeLastMeSubpage } from './me-subpage'

describe('me-subpage', () => {
    afterEach(() => localStorage.clear())

    it('finds the page under 我 from the path', () => {
        expect(meSubpageOf('/memory')).toBe('memory')
        expect(meSubpageOf('/gallery/abc')).toBe('gallery')
        expect(meSubpageOf('/review-loops/x')).toBe('loops')
        expect(meSubpageOf('/settings/voice')).toBe('settings')
        expect(meSubpageOf('/me')).toBeNull()
        expect(meSubpageOf('/memoryx')).toBeNull()
        expect(meSubpageOf('/sessions')).toBeNull()
    })

    it('opens memory the first time, then the page used last', () => {
        expect(readLastMeSubpage()).toBe('memory')
        writeLastMeSubpage('loops')
        expect(readLastMeSubpage()).toBe('loops')
        localStorage.setItem('haqi:me:last-subpage', 'bogus')
        expect(readLastMeSubpage()).toBe('memory')
    })
})
