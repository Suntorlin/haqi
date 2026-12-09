// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ApiClient } from '@/api/client'
import type { ChatToolCall } from '@/chat/types'
import { I18nProvider } from '@/lib/i18n-context'
import {
    QuestionToolOverlay,
    resetQuestionToolOverlayDraftsForTest
} from '@/components/ToolCard/QuestionToolOverlay'
import { countQuestionToolQuestions } from '@/components/ToolCard/questionTools'

function renderWithProviders(ui: React.ReactElement) {
    return render(
        <I18nProvider>
            {ui}
        </I18nProvider>
    )
}

function makeTool(): ChatToolCall {
    return {
        id: 'tool-1',
        name: 'request_user_input',
        state: 'pending',
        input: {
            questions: [
                {
                    id: 'mode',
                    header: 'Execution',
                    question: 'How should we proceed?',
                    options: [
                        { label: 'Ship it', description: 'Apply immediately' },
                        { label: 'Hold', description: 'Wait for review' }
                    ]
                }
            ]
        },
        createdAt: 0,
        startedAt: null,
        completedAt: null,
        description: null,
        permission: {
            id: 'perm-1',
            status: 'pending'
        }
    }
}

describe('QuestionToolOverlay', () => {
    afterEach(() => {
        resetQuestionToolOverlayDraftsForTest()
        cleanup()
    })

    beforeEach(() => {
        const storage = new Map<string, string>()
        const localStorageStub = {
            getItem: vi.fn((key: string) => storage.get(key) ?? null),
            setItem: vi.fn((key: string, value: string) => {
                storage.set(key, value)
            }),
            removeItem: vi.fn((key: string) => {
                storage.delete(key)
            }),
            clear: vi.fn(() => {
                storage.clear()
            })
        }
        Object.defineProperty(window, 'localStorage', {
            writable: true,
            value: localStorageStub
        })
        Object.defineProperty(globalThis, 'localStorage', {
            writable: true,
            value: localStorageStub
        })
        window.localStorage.setItem('hapi-lang', 'en')
        Object.defineProperty(window, 'matchMedia', {
            writable: true,
            value: vi.fn().mockImplementation(() => ({
                matches: false,
                media: '',
                onchange: null,
                addListener: vi.fn(),
                removeListener: vi.fn(),
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
                dispatchEvent: vi.fn(),
            })),
        })
        Object.defineProperty(navigator, 'vibrate', {
            writable: true,
            value: vi.fn()
        })
    })

    it('starts with nothing picked: submit stays disabled until an option is chosen', async () => {
        const approvePermission = vi.fn(async () => undefined)
        const api = {
            approvePermission,
            denyPermission: vi.fn()
        } as unknown as ApiClient
        const onDone = vi.fn()

        renderWithProviders(
            <QuestionToolOverlay
                api={api}
                sessionId="session-1"
                tool={makeTool()}
                disabled={false}
                onDone={onDone}
            />
        )

        expect(screen.getByText('Execution')).toBeInTheDocument()
        expect(screen.getByText('How should we proceed?')).toBeInTheDocument()

        expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled()
        fireEvent.click(screen.getByRole('button', { name: /Ship it/ }))
        fireEvent.click(screen.getByRole('button', { name: 'Submit' }))

        await waitFor(() => {
            expect(approvePermission).toHaveBeenCalledWith('session-1', 'perm-1', {
                answers: {
                    mode: {
                        answers: ['Ship it']
                    }
                }
            })
        })
        expect(onDone).toHaveBeenCalled()
    })

    it('aborts the request only when "skip this question" is pressed', async () => {
        const denyPermission = vi.fn(async () => undefined)
        const api = {
            approvePermission: vi.fn(),
            denyPermission
        } as unknown as ApiClient

        renderWithProviders(
            <QuestionToolOverlay
                api={api}
                sessionId="session-1"
                tool={makeTool()}
                disabled={false}
                onDone={vi.fn()}
            />
        )

        fireEvent.click(screen.getByRole('button', { name: 'Skip this question' }))

        await waitFor(() => {
            expect(denyPermission).toHaveBeenCalledWith('session-1', 'perm-1', {
                decision: 'abort'
            })
        })
    })

    it('can minimize and resume the question dialog', () => {
        const api = {
            approvePermission: vi.fn(),
            denyPermission: vi.fn()
        } as unknown as ApiClient

        renderWithProviders(
            <QuestionToolOverlay
                api={api}
                sessionId="session-1"
                tool={makeTool()}
                disabled={false}
                onDone={vi.fn()}
            />
        )

        fireEvent.click(screen.getByRole('button', { name: 'Fold away' }))

        expect(screen.queryByText('How should we proceed?')).not.toBeInTheDocument()
        expect(screen.getByRole('button', { name: '1 question waiting' })).toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: '1 question waiting' }))

        expect(screen.getByText('How should we proceed?')).toBeInTheDocument()
    })

    it('the inline row and the folded pill show the same count: 2 for two questions', () => {
        const tool = makeTool()
        const questions = (tool.input as { questions: unknown[] }).questions
        tool.input = {
            questions: [
                questions[0],
                {
                    id: 'scope',
                    header: 'Scope',
                    question: 'Which parts?',
                    options: [
                        { label: 'Web', description: 'Front end' },
                        { label: 'Hub', description: 'Server' }
                    ]
                }
            ]
        }
        // ToolCard's inline row uses this count.
        expect(countQuestionToolQuestions(tool)).toBe(2)

        const api = { approvePermission: vi.fn(), denyPermission: vi.fn() } as unknown as ApiClient
        renderWithProviders(
            <QuestionToolOverlay api={api} sessionId="session-1" tool={tool} disabled={false} onDone={vi.fn()} />
        )
        fireEvent.click(screen.getByRole('button', { name: 'Fold away' }))
        expect(screen.getByRole('button', { name: '2 questions waiting' })).toBeInTheDocument()
    })

    it('folds the card on Escape without aborting the request', () => {
        const denyPermission = vi.fn(async () => undefined)
        const api = {
            approvePermission: vi.fn(),
            denyPermission
        } as unknown as ApiClient

        renderWithProviders(
            <QuestionToolOverlay
                api={api}
                sessionId="session-1"
                tool={makeTool()}
                disabled={false}
                onDone={vi.fn()}
            />
        )

        fireEvent.keyDown(window, { key: 'Escape' })

        expect(screen.queryByText('How should we proceed?')).not.toBeInTheDocument()
        expect(screen.getByRole('button', { name: '1 question waiting' })).toBeInTheDocument()
        expect(denyPermission).not.toHaveBeenCalled()
    })

    it('uses viewport-fixed layout so the dialog stays inside the screen', () => {
        const api = {
            approvePermission: vi.fn(),
            denyPermission: vi.fn()
        } as unknown as ApiClient

        const { container } = renderWithProviders(
            <QuestionToolOverlay
                api={api}
                sessionId="session-1"
                tool={makeTool()}
                disabled={false}
                onDone={vi.fn()}
            />
        )

        expect(container.firstElementChild).toHaveClass('fixed', 'inset-0')
        expect(container.querySelector('.max-h-\\[calc\\(100dvh-env\\(safe-area-inset-top\\)-env\\(safe-area-inset-bottom\\)-1\\.5rem\\)\\]')).toHaveClass(
            'max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-1.5rem)]',
            'flex',
            'flex-col'
        )
    })

    it('restores draft answers after unmount and remount', async () => {
        const approvePermission = vi.fn(async () => undefined)
        const api = {
            approvePermission,
            denyPermission: vi.fn()
        } as unknown as ApiClient

        const firstRender = renderWithProviders(
            <QuestionToolOverlay
                api={api}
                sessionId="session-1"
                tool={makeTool()}
                disabled={false}
                onDone={vi.fn()}
            />
        )

        fireEvent.click(screen.getByRole('button', { name: /Hold/ }))
        fireEvent.click(screen.getByRole('button', { name: 'Fold away' }))
        firstRender.unmount()

        renderWithProviders(
            <QuestionToolOverlay
                api={api}
                sessionId="session-1"
                tool={makeTool()}
                disabled={false}
                onDone={vi.fn()}
            />
        )

        expect(screen.getByRole('button', { name: '1 question waiting' })).toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: '1 question waiting' }))
        fireEvent.click(screen.getByRole('button', { name: 'Submit' }))

        await waitFor(() => {
            expect(approvePermission).toHaveBeenCalledWith('session-1', 'perm-1', {
                answers: {
                    mode: {
                        answers: ['Hold']
                    }
                }
            })
        })
    })
})
