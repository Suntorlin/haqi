import { describe, expect, it } from 'vitest'
import { act, render } from '@testing-library/react'
import { RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet } from '@tanstack/react-router'
import { useAppGoBack } from './useAppGoBack'

let goBack: (() => void) | null = null
function Probe() {
    goBack = useAppGoBack()
    return null
}

function setup(entry: { pathname: string; state?: Record<string, unknown> }) {
    const root = createRootRoute({ component: () => <Outlet /> })
    const page = (path: string) => createRoute({ getParentRoute: () => root, path, component: Probe })
    const tree = root.addChildren([page('/sessions'), page('/sessions/$sessionId'), page('/groups')])
    const history = createMemoryHistory({ initialEntries: ['/sessions'] })
    history.push(entry.pathname, entry.state as never)
    const router = createRouter({ routeTree: tree, history })
    render(<RouterProvider router={router} />)
    return router
}

describe('useAppGoBack', () => {
    it('goes back to the page named in backTo when a chat was opened from the workbench', async () => {
        const router = setup({ pathname: '/sessions/s1', state: { backTo: '/groups' } })
        await act(async () => { await router.load() })
        await act(async () => { goBack!() })
        expect(router.state.location.pathname).toBe('/groups')
    })

    it('goes to the chat list from a chat opened anywhere else', async () => {
        const router = setup({ pathname: '/sessions/s1' })
        await act(async () => { await router.load() })
        await act(async () => { goBack!() })
        expect(router.state.location.pathname).toBe('/sessions')
    })
})
