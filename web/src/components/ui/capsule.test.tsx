import { describe, expect, it } from 'vitest'
import { capsuleEnds, capsuleEndsOfSlot } from './capsule'
import { FitText } from './FitText'

function Icon() {
    return <svg />
}

describe('capsuleEnds', () => {
    it('marks an icon before text as the lead end only', () => {
        expect(capsuleEnds(<><Icon />New session</>)).toEqual({ 'data-lead': 'icon' })
    })

    it('marks a chevron after a label as the trail end only', () => {
        expect(capsuleEnds([<FitText key="t" kind="label" text="Model" />, <Icon key="i" />])).toEqual({ 'data-trail': 'icon' })
    })

    it('treats text-only content as plain text insets', () => {
        expect(capsuleEnds(['Send', ' ', 3])).toEqual({})
        expect(capsuleEnds(<span>Label</span>)).toEqual({})
    })

    it('marks both ends for an icon-only capsule so it becomes a circle', () => {
        expect(capsuleEnds(<Icon />)).toEqual({ 'data-lead': 'icon', 'data-trail': 'icon' })
    })

    it('ignores empty nodes and honours an explicit data-capsule marker', () => {
        expect(capsuleEnds([null, false, '  ', <span key="d" data-capsule="icon" />, 'Live'])).toEqual({ 'data-lead': 'icon' })
    })

    it('reads the content of an asChild link', () => {
        expect(capsuleEndsOfSlot(<a href="/x"><Icon />Open</a>)).toEqual({ 'data-lead': 'icon' })
    })
})
