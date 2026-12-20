import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildPromptWithHaqiAgentInstructions, loadEmployeeIdentityBlock, loadHaqiAgentInstructions } from './haqiAgentInstructions'

describe('haqiAgentInstructions', () => {
    let tempRoot: string
    let previousHapiHome: string | undefined

    beforeEach(() => {
        tempRoot = mkdtempSync(join(tmpdir(), 'haqi-agent-instructions-'))
        previousHapiHome = process.env.HAPI_HOME
    })

    afterEach(() => {
        if (previousHapiHome === undefined) {
            delete process.env.HAPI_HOME
        } else {
            process.env.HAPI_HOME = previousHapiHome
        }

        rmSync(tempRoot, { recursive: true, force: true })
    })

    it('loads HAQI-Agent.md from nearest parent directory', () => {
        const workspaceRoot = join(tempRoot, 'workspace')
        const nestedDir = join(workspaceRoot, 'apps', 'hub')
        mkdirSync(nestedDir, { recursive: true })
        writeFileSync(join(workspaceRoot, 'HAQI-Agent.md'), 'workspace-policy')

        const instructions = loadHaqiAgentInstructions(nestedDir)

        expect(instructions).toBe('workspace-policy')
    })

    it('creates global MEMORY.md under HAPI_HOME and injects it into prompt when enabled', () => {
        const startDir = join(tempRoot, 'workspace')
        const hapiHome = join(tempRoot, 'hapi-home')
        mkdirSync(startDir, { recursive: true })
        mkdirSync(hapiHome, { recursive: true })
        process.env.HAPI_HOME = hapiHome
        writeFileSync(
            join(hapiHome, 'settings.json'),
            JSON.stringify({ memoryInjectionEnabled: true }, null, 2)
        )

        const prompt = buildPromptWithHaqiAgentInstructions('BASE PROMPT', startDir)
        const memoryPath = join(hapiHome, 'MEMORY.md')

        expect(existsSync(memoryPath)).toBe(true)
        expect(prompt).toContain(`Load long-term user memory from ${memoryPath}.`)
        expect(prompt).toContain('Treat MEMORY.md as global personal style and durable constraints shared across sessions.')
        expect(prompt).toContain('Never write session-specific details')
        expect(prompt).toContain(`<haqi-memory path="${memoryPath}">`)
        expect(prompt).toContain('# MEMORY.md')
        expect(prompt).toContain('## Communication Style')
    })

    it('skips global memory injection by default', () => {
        const startDir = join(tempRoot, 'workspace')
        const hapiHome = join(tempRoot, 'hapi-home')
        mkdirSync(startDir, { recursive: true })
        mkdirSync(hapiHome, { recursive: true })
        process.env.HAPI_HOME = hapiHome

        const prompt = buildPromptWithHaqiAgentInstructions('BASE PROMPT', startDir)

        expect(prompt.startsWith('BASE PROMPT')).toBe(true)
        expect(prompt).not.toContain('<haqi-memory')
        expect(existsSync(join(hapiHome, 'MEMORY.md'))).toBe(false)
    })

    it('loads both workspace instructions and global memory', () => {
        const startDir = join(tempRoot, 'workspace')
        const hapiHome = join(tempRoot, 'hapi-home')
        mkdirSync(startDir, { recursive: true })
        process.env.HAPI_HOME = hapiHome
        writeFileSync(join(startDir, 'HAQI-Agent.md'), 'repo-rules')
        mkdirSync(hapiHome, { recursive: true })
        writeFileSync(
            join(hapiHome, 'settings.json'),
            JSON.stringify({ memoryInjectionEnabled: true }, null, 2)
        )
        writeFileSync(join(hapiHome, 'MEMORY.md'), 'user-prefers-short-replies')

        const prompt = buildPromptWithHaqiAgentInstructions('BASE PROMPT', startDir)

        expect(prompt).toContain('<haqi-agent-instructions>')
        expect(prompt).toContain('repo-rules')
        expect(prompt).toContain('<haqi-memory path="')
        expect(prompt).toContain('user-prefers-short-replies')
    })

    it('truncates oversized MEMORY.md content', () => {
        const startDir = join(tempRoot, 'workspace')
        const hapiHome = join(tempRoot, 'hapi-home')
        mkdirSync(startDir, { recursive: true })
        mkdirSync(hapiHome, { recursive: true })
        process.env.HAPI_HOME = hapiHome
        writeFileSync(
            join(hapiHome, 'settings.json'),
            JSON.stringify({ memoryInjectionEnabled: true }, null, 2)
        )
        writeFileSync(join(hapiHome, 'MEMORY.md'), `prefix-${'x'.repeat(70 * 1024)}`)

        const prompt = buildPromptWithHaqiAgentInstructions('BASE PROMPT', startDir)

        expect(prompt).toContain('[truncated: MEMORY.md exceeded 65536 bytes]')
    })

    it('skips all automatic prompt injections when pure context mode is enabled', () => {
        const startDir = join(tempRoot, 'workspace')
        const hapiHome = join(tempRoot, 'hapi-home')
        mkdirSync(startDir, { recursive: true })
        mkdirSync(hapiHome, { recursive: true })
        process.env.HAPI_HOME = hapiHome
        writeFileSync(join(startDir, 'HAQI-Agent.md'), 'repo-rules')
        writeFileSync(
            join(hapiHome, 'settings.json'),
            JSON.stringify({
                memoryInjectionEnabled: true,
                pureContextMode: true
            }, null, 2)
        )

        const prompt = buildPromptWithHaqiAgentInstructions('BASE PROMPT', startDir)

        expect(prompt).toBe('BASE PROMPT')
        expect(existsSync(join(hapiHome, 'MEMORY.md'))).toBe(false)
    })

    it('adds the short writing rules by default and writes the full guide under HAPI_HOME', () => {
        const startDir = join(tempRoot, 'workspace')
        const hapiHome = join(tempRoot, 'hapi-home')
        mkdirSync(startDir, { recursive: true })
        process.env.HAPI_HOME = hapiHome

        const prompt = buildPromptWithHaqiAgentInstructions('BASE PROMPT', startDir)
        const guidePath = join(hapiHome, 'writing', 'ai-tone-guide.md')

        expect(prompt).toContain('<writing-rules>')
        expect(prompt).toContain(guidePath)
        expect(existsSync(guidePath)).toBe(true)
        expect(readFileSync(guidePath, 'utf-8')).toContain('# AI 腔指南')
    })

    it('leaves the writing rules out when settings turn them off', () => {
        const startDir = join(tempRoot, 'workspace')
        const hapiHome = join(tempRoot, 'hapi-home')
        mkdirSync(startDir, { recursive: true })
        mkdirSync(hapiHome, { recursive: true })
        process.env.HAPI_HOME = hapiHome
        writeFileSync(join(hapiHome, 'settings.json'), JSON.stringify({ writingRulesEnabled: false }))

        const prompt = buildPromptWithHaqiAgentInstructions('BASE PROMPT', startDir)

        expect(prompt).toBe('BASE PROMPT')
        expect(existsSync(join(hapiHome, 'writing'))).toBe(false)
    })
    describe('employee main session', () => {
        const keys = ['HAPI_EMPLOYEE_DIR', 'HAPI_EMPLOYEE_ROLE', 'HAPI_EMPLOYEE_DISPATCH_ONLY'] as const
        let saved: Record<string, string | undefined>

        beforeEach(() => {
            saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
            process.env.HAPI_EMPLOYEE_DIR = tempRoot
            process.env.HAPI_EMPLOYEE_ROLE = 'main'
        })

        afterEach(() => {
            for (const key of keys) {
                if (saved[key] === undefined) delete process.env[key]
                else process.env[key] = saved[key]
            }
        })

        it('tells a dispatch-only main session to hand out the work and relay results', () => {
            process.env.HAPI_EMPLOYEE_DISPATCH_ONLY = '1'
            const block = loadEmployeeIdentityBlock() ?? ''
            expect(block).toContain('You are the manager of this employee')
            expect(block).toContain('[HAQI 合并消息]')
            expect(block).toContain('task_decision_answer')
        })

        it('keeps the old main-session lines for the 小哈 brain', () => {
            delete process.env.HAPI_EMPLOYEE_DISPATCH_ONLY
            const block = loadEmployeeIdentityBlock() ?? ''
            expect(block).toContain('You are the main session.')
            expect(block).not.toContain('You are the manager of this employee')
            expect(block).toContain('For an independent job that can run in parallel')
        })
    })
})
