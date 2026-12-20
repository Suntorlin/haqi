import { afterEach, describe, expect, it, vi } from 'vitest'
import en from './locales/en'
import zhCN from './locales/zh-CN'
import { WORKBENCH_LINK_ENV, openWorkbenchLink, readWorkbenchLinks } from './workbench-links'

describe('workbench links', () => {
    afterEach(() => vi.restoreAllMocks())

    it('keeps the sites that have a public https address, in order', () => {
        const links = readWorkbenchLinks({
            VITE_WORKBENCH_DIRECTOR_URL: 'https://director.example.com',
            VITE_WORKBENCH_MARKET_URL: ' https://market.example.com/ '
        })
        expect(links).toEqual([
            { key: 'market', url: 'https://market.example.com/' },
            { key: 'director', url: 'https://director.example.com/' }
        ])
    })

    it('leaves out an address that is missing, local or not https', () => {
        expect(readWorkbenchLinks({})).toEqual([])
        expect(readWorkbenchLinks({
            VITE_WORKBENCH_MARKET_URL: 'http://market.example.com',
            VITE_WORKBENCH_QIHAO_URL: 'https://localhost:3000',
            VITE_WORKBENCH_DIRECTOR_URL: 'not an address'
        })).toEqual([])
    })

    it('has a name, a short name and a line of text in both languages', () => {
        for (const item of WORKBENCH_LINK_ENV) {
            for (const field of ['title', 'short', 'desc']) {
                const key = `mePage.workbench.${item.key}.${field}`
                expect((zhCN as Record<string, string>)[key], key).toBeTruthy()
                expect((en as Record<string, string>)[key], key).toBeTruthy()
            }
        }
    })

    it('opens in a new tab', () => {
        const open = vi.spyOn(window, 'open').mockReturnValue(null)
        openWorkbenchLink({ key: 'market', url: 'https://market.example.com/' })
        expect(open).toHaveBeenCalledWith('https://market.example.com/', '_blank', 'noopener,noreferrer')
    })
})
