/**
 * HAPI MCP server
 * Provides HAPI CLI specific tools including chat session title management
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { AddressInfo } from "node:net";
import { logger } from "@/ui/logger";
import { ApiSessionClient } from "@/api/apiSession";
import { randomUUID } from "node:crypto";
import { isLowSignalTitle, normalizeTitleCandidate } from "@/utils/titlePolicy";
import { configuration } from "@/configuration";
import { HubProtocolError, requestHubJson } from "@/api/hubHttp";
import { HAQI_TOOL_NAMES, haqiCapability, haqiServerInstructions } from "@hapi/protocol/haqiProtocol";
import { localMediaLinks, replaceMarkdownSection } from "@/mcp/reportMarkdown";
import { checkAiTone, formatAiToneNotice } from "@/agent/utils/aiTone";
import { isWritingRulesEnabled } from "@/agent/utils/haqiAgentInstructions";
import { HAQI_TOOL_TEXT, reportKitWarning, reportLayoutHints } from "@/mcp/hapiMcpTools";
import type { RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";

type JsonObject = Record<string, unknown>;

const MEDIA_TYPES: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
    mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4'
}

/** The media type of a local file by its extension, so a video plays in the report instead of being a download. */
export function mediaTypeOf(path: string): string | undefined {
    return MEDIA_TYPES[path.split('.').pop()?.toLowerCase() ?? '']
}

function summarizeJson(payload: unknown): string {
    return JSON.stringify(payload, null, 2);
}

export async function startHappyServer(client: ApiSessionClient) {


    /** The page is read here, on the session's machine, so the hub never reads local paths. */
    const readHtmlPage = async (path: string | undefined): Promise<string | undefined> => {
        if (!path) return undefined;
        return await readFile(path, 'utf8');
    };

    // Report tools answer in a few lines: echoing the whole report (markdown, every asset, every share) back
    // into the agent's context cost tokens on every call and carried nothing the agent needs.
    const buildReportResult = (summary: string) => ({ content: [{ type: 'text' as const, text: summary }], isError: false })
    const reportLine = (payload: JsonObject): string => {
        const report = payload.report as JsonObject | undefined
        const assets = Array.isArray(report?.assets) ? report.assets.length : 0
        const url = typeof report?.publicShareUrl === 'string' ? report.publicShareUrl : null
        return `${url ? `Public share: ${url}` : ''}${assets ? `\nAssets: ${assets}` : ''}`
    }
    // ![caption](/abs/path.png) or (file:///...) or (~/...): upload the file and put asset://<id> in its place.
    const uploadLocalMedia = async (reportId: string, markdown: string | undefined): Promise<{ markdown: string | undefined; uploaded: number }> => {
        if (!markdown) return { markdown, uploaded: 0 }
        let next = markdown
        let uploaded = 0
        for (const { whole, caption, path: rawPath } of localMediaLinks(markdown)) {
            const sourcePath = rawPath.startsWith('file://') ? decodeURIComponent(rawPath.slice(7)) : rawPath.startsWith('~/') ? join(homedir(), rawPath.slice(2)) : rawPath
            if (!existsSync(sourcePath) || !statSync(sourcePath).isFile()) continue
            try {
                const payload = await requestHubJson(`/api/reports/${encodeURIComponent(reportId)}/assets`, {
                    method: 'POST',
                    body: JSON.stringify({ sourcePath, caption: caption || undefined, mimeType: mediaTypeOf(sourcePath) })
                })
                const ref = (payload.asset as JsonObject | undefined)?.markdownRef
                if (typeof ref === 'string') { next = next.replace(whole, () => `![${caption}](${ref})`); uploaded += 1 }
            } catch (error) {
                // A file the hub refuses stays a plain path; the report itself is already saved.
                logger.debug('[report] local file not uploaded', sourcePath, error)
            }
        }
        return { markdown: next, uploaded }
    }
    /** Scans what the reader gets for AI tone; empty when clean or when the writing rules are off. */
    const aiToneNotice = (texts: Array<string | undefined>, reportId?: string): string => {
        if (!isWritingRulesEnabled()) return '';
        const text = texts.filter((part): part is string => typeof part === 'string' && part.length > 0).join('\n');
        return text ? formatAiToneNotice(checkAiTone(text), reportId) : '';
    };
    // section: replace one "## " part of the stored markdown instead of sending the whole report again.
    const replaceSection = async (reportId: string, section: string, markdown: string): Promise<string> => {
        const payload = await requestHubJson(`/api/reports/${encodeURIComponent(reportId)}`, { method: 'GET' })
        return replaceMarkdownSection(String((payload.report as JsonObject | undefined)?.markdown ?? ''), section, markdown)
    }

    const buildToolResult = (payload: JsonObject, summary: string) => ({
        content: [
            {
                type: "text" as const,
                text: `${summary}\n\n${summarizeJson(payload)}`
            }
        ],
        isError: false
    });

    /** What happens to a handoff report, in words the agent acts on. */
    const handoffLine = (payload: JsonObject): string => {
        const handoff = payload.handoff as JsonObject | null | undefined;
        if (!handoff) return '';
        if (handoff.enabled === false) return '\nHandoff: the notes export is off on this hub. Nothing is copied.';
        if (typeof handoff.problem === 'string' && handoff.problem) {
            const choices = Array.isArray(handoff.candidates) ? handoff.candidates.map(String).slice(0, 12).join('; ') : '';
            return `\nHandoff: ${handoff.problem} Set handoff.folder with report_update.${choices ? ` Choices: ${choices}` : ''}`;
        }
        const summary = handoff.summaryMissing ? ' Add handoff.summary (the one-line index entry).' : '';
        return `\nHandoff: after the session ends, HAQI copies this report to "${String(handoff.folder)}" and lists it in the notes index.${summary}`;
    };

    const toHandoffBody = (handoff: { folder?: string; summary?: string; short_title?: string } | undefined) => handoff
        ? { folder: handoff.folder, summary: handoff.summary, shortTitle: handoff.short_title }
        : undefined;

    // A refused HAQI protocol call carries its code and the next step; the agent reads both.
    const buildToolError = (label: string, error: unknown) => ({
        content: [
            {
                type: "text" as const,
                text: error instanceof HubProtocolError
                    ? `${label}: ${error.message}\nCode: ${error.code}\nNext: ${error.next}`
                    : `${label}: ${error instanceof Error ? error.message : String(error)}`
            }
        ],
        isError: true
    });

    const textResult = (text: string) => ({ content: [{ type: 'text' as const, text }], isError: false });

    // Handler that sends title updates via the client
    const handler = async (title: string, shortTitle?: string) => {
        const normalizedTitle = normalizeTitleCandidate(title);
        // A short title is a few words; a long one is not short and is dropped, the title still changes.
        const short = shortTitle ? normalizeTitleCandidate(shortTitle) : '';
        const normalizedShort = short.length <= 40 ? short : '';
        const currentTitle = client.getCurrentSummaryText();
        const shouldSkipLowSignalUpdate = Boolean(
            currentTitle
            && !isLowSignalTitle(currentTitle)
            && isLowSignalTitle(normalizedTitle)
        );

        logger.debug('[hapiMCP] Changing title to:', normalizedTitle);

        if (!normalizedTitle) {
            return { success: false, error: 'Title cannot be empty.' };
        }
        if (shouldSkipLowSignalUpdate) {
            logger.debug('[hapiMCP] Skipping low-signal title update', {
                currentTitle,
                requestedTitle: normalizedTitle
            });
            return { success: true, skipped: true, title: currentTitle };
        }

        try {
            // Send title as a summary message, similar to title generator
            client.sendClaudeSessionMessage({
                type: 'summary',
                summary: normalizedTitle,
                ...(normalizedShort && normalizedShort !== normalizedTitle ? { short: normalizedShort } : {}),
                leafUuid: randomUUID()
            });
            
            return { success: true, skipped: false, title: normalizedTitle };
        } catch (error) {
            return { success: false, error: String(error) };
        }
    };

    //
    // Create the MCP server
    //

    // The instructions go into the agent's system prompt when it connects, also when the tool schemas load later.
    const mcp = new McpServer({
        name: "HAQI MCP",
        version: "1.0.0",
    }, { instructions: haqiServerInstructions() });

    type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError: boolean };
    const registered = new Map<string, RegisteredTool>();

    /**
     * A write that 小哈 must not do on a voice request. The hub decides (it reads the session's own messages), so a
     * prompt cannot talk the session past it. An older hub without the protocol routes lets the call through.
     */
    const confirmed = async (name: string): Promise<ToolResult | null> => {
        try {
            await requestHubJson('/api/protocol/guard', { method: 'POST', body: JSON.stringify({ sessionId: client.sessionId, tool: name }) });
            return null;
        } catch (error) {
            return error instanceof HubProtocolError ? buildToolError(`${name} not done`, error) : null;
        }
    };

    /** Registers one tool of the HAQI protocol registry: the title and the audience from the registry, the text here. */
    const tool = <A,>(name: string, handler: (args: A) => Promise<ToolResult>) => {
        const capability = haqiCapability(name);
        const text = HAQI_TOOL_TEXT[name];
        if (!capability || !text) throw new Error(`HAQI tool ${name} is not in the protocol registry`);
        const run = capability.risk === 'confirm'
            ? async (args: A) => (await confirmed(name)) ?? await handler(args)
            : handler;
        registered.set(name, mcp.registerTool<any, any>(name, { title: capability.title, description: text.description, inputSchema: text.inputSchema }, run as any));
    };

    /**
     * Shows only the tools of this session's role. It runs when the agent lists the tools (it connects after the first
     * message, when the hub knows the session's task or schedule). When the hub cannot tell, every tool stays.
     */
    const applyRole = async (): Promise<void> => {
        let allowed: Set<string> | null = null;
        try {
            const payload = await requestHubJson(`/api/protocol/whoami?brief=1&sessionId=${encodeURIComponent(client.sessionId)}`, { signal: AbortSignal.timeout(3000) });
            if (Array.isArray(payload.tools)) allowed = new Set(payload.tools.map(String));
        } catch (error) {
            logger.debug('[hapiMCP] role unknown, keeping every tool', error);
        }
        for (const [name, registeredTool] of registered) {
            const show = !allowed || allowed.has(name);
            if (show !== registeredTool.enabled) {
                if (show) registeredTool.enable();
                else registeredTool.disable();
            }
        }
    };

    tool('change_title', async (args: { title: string; short_title?: string }) => {
        const response = await handler(args.title, args.short_title);
        logger.debug('[hapiMCP] Response:', response);
        
        if (response.success) {
            const message = response.skipped
                ? `Kept existing chat title: "${response.title}".`
                : `Successfully changed chat title to: "${response.title ?? args.title}"`;
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: message,
                    },
                ],
                isError: false,
            };
        } else {
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: `Failed to change chat title: ${response.error || 'Unknown error'}`,
                    },
                ],
                isError: true,
            };
        }
    });

    tool('report_create', async (args: {
        session_id?: string
        task_id?: string
        title?: string
        status?: string
        markdown?: string
        html_path?: string
        metadata?: unknown
        handoff?: { folder?: string; summary?: string; short_title?: string }
        share_expires_in_hours?: number
    }) => {
        try {
            const pageHtml = await readHtmlPage(args.html_path);
            const payload = await requestHubJson('/api/reports', {
                method: 'POST',
                body: JSON.stringify({
                    sessionId: args.session_id ?? client.sessionId,
                    taskId: args.task_id,
                    title: args.title,
                    status: args.status,
                    markdown: args.markdown,
                    html: pageHtml,
                    metadata: args.metadata,
                    handoff: toHandoffBody(args.handoff),
                    createShare: true,
                    shareExpiresInHours: args.share_expires_in_hours
                })
            });
            const report = payload.report as JsonObject | undefined;
            const reportId = typeof report?.id === 'string' ? report.id : null;
            const media = reportId ? await uploadLocalMedia(reportId, args.markdown) : { markdown: args.markdown, uploaded: 0 };
            if (reportId && media.uploaded > 0) {
                await requestHubJson(`/api/reports/${encodeURIComponent(reportId)}`, { method: 'PATCH', body: JSON.stringify({ markdown: media.markdown }) });
            }
            const summary = `Report created: ${reportId ?? ''}\n${reportLine(payload)}${media.uploaded ? `\nUploaded ${media.uploaded} local file(s) into the text.` : ''}`
                + handoffLine(payload) + reportKitWarning(pageHtml) + (pageHtml ? '' : reportLayoutHints(media.markdown))
                + aiToneNotice([args.title, args.markdown, pageHtml], reportId ?? undefined);
            return buildReportResult(summary);
        } catch (error) {
            return buildToolError('Failed to create report', error);
        }
    });

    tool('memory_propose', async (args: { text: string; said_by_user?: boolean }) => {
        try {
            const payload = await requestHubJson('/api/memories/propose', {
                method: 'POST',
                body: JSON.stringify({ text: args.text, said: args.said_by_user ?? false, sessionId: client.sessionId })
            });
            const result = payload.result as JsonObject | undefined;
            const message = typeof result?.message === 'string' ? result.message : 'Memory proposed.';
            return { content: [{ type: 'text' as const, text: message }], isError: false };
        } catch (error) {
            return buildToolError('Failed to propose memory', error);
        }
    });

    tool('memory_search', async (args: { query: string; limit?: number; tag?: string }) => {
        try {
            // The session id scopes the search: an employee session sees the shared pool plus its own memories only.
            const query = new URLSearchParams({ q: args.query, limit: String(args.limit ?? 8), sessionId: client.sessionId });
            if (args.tag) query.set('tag', args.tag);
            const payload = await requestHubJson(`/api/memories/search?${query.toString()}`);
            const hits = Array.isArray(payload.hits) ? payload.hits as JsonObject[] : [];
            const lines = hits.map((hit) => `- [${String(hit.level)} · ${hit.scope ? String(hit.scope) : 'global'} · ${String(hit.status)}] ${String(hit.text)}${Array.isArray(hit.tags) && hit.tags.length > 0 ? ` #${hit.tags.join(' #')}` : ''}`);
            return { content: [{ type: 'text' as const, text: lines.length > 0 ? lines.join('\n') : 'No matching memory.' }], isError: false };
        } catch (error) {
            return buildToolError('Failed to search memory', error);
        }
    });

    tool('whoami', async () => {
        try {
            const payload = await requestHubJson(`/api/protocol/whoami?sessionId=${encodeURIComponent(client.sessionId)}`);
            return textResult(typeof payload.text === 'string' ? payload.text : summarizeJson(payload));
        } catch (error) {
            return buildToolError('Failed to resolve who you are', error);
        }
    });

    tool('log', async (args: { kind: string; text: string; ref?: string }) => {
        try {
            const payload = await requestHubJson('/api/employees/log', {
                method: 'POST',
                body: JSON.stringify({ sessionId: client.sessionId, kind: args.kind, text: args.text, ref: args.ref })
            });
            return textResult(typeof payload.message === 'string' ? payload.message : 'Logged.');
        } catch (error) {
            return buildToolError('Failed to write the work log', error);
        }
    });

    tool('find', async (args: { kind: string; query?: string; limit?: number }) => {
        try {
            const query = new URLSearchParams({ sessionId: client.sessionId, kind: args.kind });
            if (args.query) query.set('query', args.query);
            if (args.limit) query.set('limit', String(args.limit));
            const payload = await requestHubJson(`/api/protocol/find?${query.toString()}`);
            return textResult(String(payload.text ?? ''));
        } catch (error) {
            return buildToolError(`Failed to find ${args.kind}`, error);
        }
    });

    tool('get', async (args: { ref: string; turns?: number }) => {
        try {
            const query = new URLSearchParams({ sessionId: client.sessionId, ref: args.ref });
            if (args.turns) query.set('turns', String(args.turns));
            const payload = await requestHubJson(`/api/protocol/get?${query.toString()}`);
            return textResult(String(payload.text ?? ''));
        } catch (error) {
            return buildToolError(`Failed to get ${args.ref}`, error);
        }
    });

    tool('stats', async (args: { view: string }) => {
        try {
            const query = new URLSearchParams({ sessionId: client.sessionId, view: args.view });
            const payload = await requestHubJson(`/api/protocol/stats?${query.toString()}`);
            return textResult(String(payload.text ?? ''));
        } catch (error) {
            return buildToolError(`Failed to read ${args.view} stats`, error);
        }
    });

    tool('send', async (args: { to: string; kind?: string; text: string; thread?: string; deadline_minutes?: number }) => {
        try {
            const payload = await requestHubJson('/api/protocol/send', {
                method: 'POST',
                body: JSON.stringify({ sessionId: client.sessionId, to: args.to, kind: args.kind ?? 'tell', text: args.text, thread: args.thread, deadline_minutes: args.deadline_minutes })
            });
            return textResult(`${String(payload.message ?? 'Sent.')}\nthread=${String(payload.thread ?? '')}`);
        } catch (error) {
            return buildToolError('Failed to send the message', error);
        }
    });

    tool('spawn', async (args: { task: string; title?: string; key?: string }) => {
        try {
            const payload = await requestHubJson('/api/employees/clones', {
                method: 'POST',
                body: JSON.stringify({ sessionId: client.sessionId, text: args.task, title: args.title, key: args.key })
            });
            const summary = payload.outcome === 'sent'
                ? `The live clone session/${String(payload.sessionId)} got the job.`
                : payload.outcome === 'resumed'
                ? `The resident clone session/${String(payload.sessionId)} came back and got the job.`
                : `Clone started: session/${String(payload.sessionId)}. It sends its result back to you with send; go on with your other work.`;
            return buildToolResult(payload, summary);
        } catch (error) {
            return buildToolError('Failed to start the clone', error);
        }
    });

    tool('ask_user', async (args: { task_id?: string; question: string; context?: string; options: Array<{ label: string; good?: string; cost?: string }>; recommended?: string }) => {
        try {
            if (args.task_id) {
                const payload = await requestHubJson(`/api/tasks/${encodeURIComponent(args.task_id)}/decisions`, {
                    method: 'POST',
                    body: JSON.stringify({ question: args.question, context: args.context, options: args.options, recommended: args.recommended, sessionId: client.sessionId })
                });
                return textResult(typeof payload.message === 'string' ? payload.message : 'Asked.');
            }
            const options = args.options.map((option) => [option.label, option.good && `+ ${option.good}`, option.cost && `- ${option.cost}`].filter(Boolean).join(' '));
            await requestHubJson('/api/protocol/ask_user', {
                method: 'POST',
                body: JSON.stringify({ sessionId: client.sessionId, question: args.question, options, recommended: args.recommended })
            });
            return textResult('The user got a notification. Now end your turn with the question and the options. The answer comes as the next user message.');
        } catch (error) {
            return buildToolError('Failed to ask the user', error);
        }
    });

    tool('report_update', async (args: {
        report_id: string
        task_id?: string
        title?: string
        status?: string
        markdown?: string
        section?: string
        html_path?: string
        metadata?: unknown
        handoff?: { folder?: string; summary?: string; short_title?: string }
    }) => {
        try {
            const pageHtml = args.html_path === '' ? '' : await readHtmlPage(args.html_path);
            const media = await uploadLocalMedia(args.report_id, args.markdown);
            const markdown = args.section && media.markdown !== undefined
                ? await replaceSection(args.report_id, args.section, media.markdown)
                : media.markdown;
            const payload = await requestHubJson(`/api/reports/${encodeURIComponent(args.report_id)}`, {
                method: 'PATCH',
                body: JSON.stringify({
                    taskId: args.task_id,
                    title: args.title,
                    status: args.status,
                    markdown,
                    html: pageHtml,
                    metadata: args.metadata,
                    handoff: toHandoffBody(args.handoff)
                })
            });
            return buildReportResult(`Report updated: ${args.report_id}${args.section ? ` (part "${args.section}")` : ''}\n${reportLine(payload)}${media.uploaded ? `\nUploaded ${media.uploaded} local file(s) into the text.` : ''}${handoffLine(payload)}${reportKitWarning(pageHtml)}${pageHtml ? '' : reportLayoutHints(markdown)}`
                // Only what this call wrote: with section, the one part, not the whole stored report.
                + aiToneNotice([args.title, args.markdown, pageHtml || undefined], args.report_id));
        } catch (error) {
            return buildToolError(`Failed to update report ${args.report_id}`, error);
        }
    });

    tool('handoff_folders', async () => {
        try {
            const payload = await requestHubJson(`/api/handoff/folders?sessionId=${encodeURIComponent(client.sessionId)}`);
            if (payload.enabled === false) {
                return { content: [{ type: 'text' as const, text: 'The notes export is off on this hub. Nothing is copied.' }], isError: false };
            }
            const folders = Array.isArray(payload.candidates) ? payload.candidates.map(String) : [];
            const text = folders.length > 0
                ? `Folders (relative to the notes root), most used first:\n${folders.map((folder) => `- ${folder}`).join('\n')}`
                : 'No folder found yet. Ask the user where handoffs of this project go.';
            return { content: [{ type: 'text' as const, text }], isError: false };
        } catch (error) {
            return buildToolError('Failed to list handoff folders', error);
        }
    });

    tool('report_add_asset', async (args: {
        report_id: string
        filename?: string
        mime_type?: string
        content_base64?: string
        content_data_url?: string
        source_path?: string
        caption?: string
    }) => {
        try {
            const content = args.content_data_url ?? args.content_base64;
            const payload = await requestHubJson(`/api/reports/${encodeURIComponent(args.report_id)}/assets`, {
                method: 'POST',
                body: JSON.stringify({
                    filename: args.filename,
                    mimeType: args.mime_type,
                    content,
                    sourcePath: args.source_path,
                    caption: args.caption
                })
            });
            const asset = payload.asset as JsonObject | undefined;
            return buildReportResult(`Asset added: ${String(asset?.markdownRef ?? '')} (${String(asset?.mimeType ?? '')})`);
        } catch (error) {
            return buildToolError(`Failed to add asset for report ${args.report_id}`, error);
        }
    });

    tool('report_create_share', async (args: { report_id: string; expires_in_hours?: number; created_by?: string }) => {
        try {
            const payload = await requestHubJson(`/api/reports/${encodeURIComponent(args.report_id)}/shares`, {
                method: 'POST',
                body: JSON.stringify({
                    expiresInHours: args.expires_in_hours,
                    createdBy: args.created_by
                })
            });
            const share = payload.share as JsonObject | undefined;
            const shareUrl = typeof share?.shareUrl === 'string' ? share.shareUrl : null;
            const summary = shareUrl
                ? `Report share created: ${shareUrl}`
                : `Report share created for ${args.report_id}`;
            return buildToolResult(payload, summary);
        } catch (error) {
            return buildToolError(`Failed to create share for report ${args.report_id}`, error);
        }
    });

    tool('task_escalate', async (args: { text: string; files?: string[] }) => {
        try {
            // The files are read here, on the session's machine, like report_create's html_path.
            const files = await Promise.all((args.files ?? []).map(async (path) => ({
                filename: path.split('/').pop() || 'file',
                mimeType: 'application/octet-stream',
                content: Buffer.from(await readFile(path)).toString('base64')
            })))
            const payload = await requestHubJson('/api/tasks', {
                method: 'POST',
                body: JSON.stringify({ text: args.text, fromSessionId: client.sessionId, ...(files.length > 0 ? { files } : {}) })
            })
            const task = payload.task as JsonObject | undefined
            const summary = `Task created: ${String(task?.id ?? '?')}. HAQI drafts the acceptance criteria now; the user confirms them before work starts. The delivery summary will arrive in this session — go on with your other work.`
            return buildToolResult({ task: { id: task?.id, name: task?.name, status: task?.status } }, summary)
        } catch (error) {
            return buildToolError('Failed to escalate into a task', error)
        }
    });

    const taskRunTool = (name: string, title: string, path: (args: any) => string, body: (args: any) => unknown) => {
        tool(name, async (args: any) => {
            try {
                const payload = await requestHubJson(path(args), { method: 'POST', body: JSON.stringify(body(args)) });
                const message = typeof payload.message === 'string' ? payload.message : 'Done.';
                return { content: [{ type: 'text' as const, text: message }], isError: false };
            } catch (error) {
                return buildToolError(`Failed: ${title}`, error);
            }
        });
    };
    const taskPath = (args: { task_id: string }, rest: string) => `/api/tasks/${encodeURIComponent(args.task_id)}/${rest}`;
    taskRunTool('task_plan_submit', 'Submit Task Plan', (a) => taskPath(a, 'plan'), (a) => ({
        subtasks: a.subtasks.map((s: any) => ({ id: s.id, title: s.title, brief: s.brief, criteria: s.criteria ?? [], dependsOn: s.depends_on ?? [] }))
    }));
    taskRunTool('subtask_done', 'Subtask Done', (a) => taskPath(a, 'subtasks/done'), (a) => ({
        subtaskId: a.subtask_id, summary: a.summary, evidence: a.evidence ?? []
    }));
    taskRunTool('task_decision_answer', 'Decide for the Employee', (a) => taskPath(a, `decisions/${encodeURIComponent(a.decision_id)}/employee`), (a) => ({
        label: a.label, reason: a.reason, sessionId: client.sessionId
    }));
    taskRunTool('task_integrated', 'Branches Merged', (a) => taskPath(a, 'integrated'), (a) => ({
        branch: a.branch, worktreePath: a.worktree_path, summary: a.summary
    }));
    taskRunTool('task_review_submit', 'Submit Task Review', (a) => taskPath(a, 'review'), (a) => ({
        results: a.results.map((r: any) => ({ criterionId: r.criterion_id, status: r.status, evidence: r.evidence })), suggestions: a.suggestions ?? []
    }));

    type ScheduleArgs = {
        id?: string; name?: string; prompt?: string; prompt_file?: string; cron?: string; run_at?: string; timezone?: string
        directory?: string; model?: string; permission_mode?: string; max_minutes?: number; enabled?: boolean; manual?: boolean
        session_target?: string
    };
    const scheduleBody = (args: ScheduleArgs, creating: boolean): JsonObject => {
        const body: JsonObject = {};
        if (args.name !== undefined) body.name = args.name;
        if (args.prompt !== undefined) body.prompt = args.prompt;
        if (args.prompt_file !== undefined) body.promptFile = args.prompt_file;
        if (args.directory !== undefined) body.directory = args.directory;
        if (args.model !== undefined) body.model = args.model;
        if (args.permission_mode !== undefined) body.permissionMode = args.permission_mode;
        if (args.max_minutes !== undefined) body.maxMinutes = args.max_minutes;
        if (args.enabled !== undefined) body.enabled = args.enabled;
        if (args.session_target !== undefined) body.sessionTarget = args.session_target;
        if (args.run_at) {
            const at = Date.parse(args.run_at);
            if (!Number.isFinite(at)) throw new Error(`run_at is not an ISO 8601 time: ${args.run_at}`);
            body.spec = { kind: 'once', at };
        } else if (args.cron) {
            body.spec = { kind: 'cron', expr: args.cron.trim() };
        } else if (creating || args.manual) {
            body.spec = { kind: 'manual' };
        }
        if (args.timezone !== undefined || creating) body.timezone = args.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
        return body;
    };
    const describeSchedule = (schedule: JsonObject): string => {
        const next = typeof schedule.nextRunAt === 'number' ? new Date(schedule.nextRunAt).toISOString() : 'none';
        const last = schedule.lastRun as JsonObject | null | undefined;
        const lastText = last ? `${String(last.status)}${last.summary ? ` (${String(last.summary)})` : ''}` : 'never ran';
        return `- ${String(schedule.id)} · ${String(schedule.name)} · ${JSON.stringify(schedule.spec)} ${String(schedule.timezone)} · ${schedule.enabled ? 'active' : 'paused'} · next ${next} · last ${lastText}`;
    };

    tool('scheduled_run_done', async (args: { status: string; summary: string; links?: string[] }) => {
        try {
            await requestHubJson('/api/schedules/runs/done', {
                method: 'POST',
                body: JSON.stringify({ sessionId: client.sessionId, status: args.status, summary: args.summary, links: args.links ?? [] })
            });
            return { content: [{ type: 'text' as const, text: `Run recorded as ${args.status}.` }], isError: false };
        } catch (error) {
            return buildToolError('Failed to record the scheduled run', error);
        }
    });

    tool('schedule_create', async (args: ScheduleArgs) => {
        try {
            const payload = await requestHubJson('/api/schedules', {
                method: 'POST',
                body: JSON.stringify({ ...scheduleBody(args, true), fromSessionId: client.sessionId })
            });
            const schedule = payload.schedule as JsonObject;
            return { content: [{ type: 'text' as const, text: `Scheduled task created.\n${describeSchedule(schedule)}` }], isError: false };
        } catch (error) {
            return buildToolError('Failed to create the scheduled task', error);
        }
    });

    tool('schedule_update', async (args: ScheduleArgs & { id: string }) => {
        try {
            const payload = await requestHubJson(`/api/schedules/${encodeURIComponent(args.id)}`, {
                method: 'PATCH',
                body: JSON.stringify(scheduleBody(args, false))
            });
            return { content: [{ type: 'text' as const, text: `Scheduled task updated.\n${describeSchedule(payload.schedule as JsonObject)}` }], isError: false };
        } catch (error) {
            return buildToolError(`Failed to update scheduled task ${args.id}`, error);
        }
    });

    tool('task_draft_submit', async (args: {
        task_id: string
        tag?: string
        repo_path?: string
        machine_id?: string
        machine_reason?: string
        goal: string
        non_goals?: string[]
        criteria: Array<{ text: string; source: 'principle' | 'repo' | 'inferred'; source_ref?: string; verify: string }>
        questions?: Array<{ id: string; text: string; options: Array<{ id: string; label: string; good?: string; cost?: string }>; default: string; precedent_ref?: string }>
    }) => {
        try {
            const payload = await requestHubJson(`/api/tasks/${encodeURIComponent(args.task_id)}/draft`, {
                method: 'POST',
                body: JSON.stringify({
                    tag: args.tag,
                    repoPath: args.repo_path,
                    machineId: args.machine_id,
                    machineReason: args.machine_reason,
                    goal: args.goal,
                    nonGoals: args.non_goals ?? [],
                    criteria: args.criteria.map((criterion) => ({
                        text: criterion.text,
                        source: criterion.source,
                        sourceRef: criterion.source_ref,
                        verify: criterion.verify
                    })),
                    questions: (args.questions ?? []).map((question) => ({
                        id: question.id,
                        text: question.text,
                        options: question.options,
                        default: question.default,
                        precedentRef: question.precedent_ref
                    }))
                })
            });
            const message = typeof payload.message === 'string' ? payload.message : 'Draft submitted.';
            return { content: [{ type: 'text' as const, text: message }], isError: false };
        } catch (error) {
            return buildToolError('Failed to submit the task draft', error);
        }
    });

    tool('review_loop_worker_submit', async (args: {
        loop_id: string
        round_id: string
        raw_response: string
        summary?: string
        diff: string
        files_changed: string[]
        commands: { command: string; exit_code: number; stdout: string; stderr: string }[]
        exit_status: 'success' | 'error'
    }) => {
        try {
            const payload = await requestHubJson(
                `/api/review-loops/${encodeURIComponent(args.loop_id)}/rounds/${encodeURIComponent(args.round_id)}/worker-output`,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        workerOutput: {
                            rawResponse: args.raw_response,
                            summary: args.summary,
                            diff: args.diff,
                            filesChanged: args.files_changed,
                            commands: args.commands.map((c: any) => ({
                                command: c.command,
                                exitCode: c.exit_code,
                                stdout: c.stdout,
                                stderr: c.stderr
                            })),
                            exitStatus: args.exit_status
                        }
                    })
                }
            );
            return buildToolResult(payload, 'Worker output submitted successfully.');
        } catch (error) {
            return buildToolError('Failed to submit worker output', error);
        }
    });

    tool('review_loop_reviewer_submit', async (args: {
        loop_id: string
        round_id: string
        action: 'continue' | 'pass' | 'abort' | 'notify_user'
        feedback: string
        user_message?: string
        progress: number
        criteria_status: { criteria: string; status: 'met' | 'not_met' | 'unclear'; note?: string }[]
    }) => {
        try {
            const payload = await requestHubJson(
                `/api/review-loops/${encodeURIComponent(args.loop_id)}/rounds/${encodeURIComponent(args.round_id)}/verdict`,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        verdict: {
                            action: args.action,
                            feedback: args.feedback,
                            userMessage: args.user_message,
                            progress: args.progress,
                            criteriaStatus: args.criteria_status.map((c: any) => ({
                                criteria: c.criteria,
                                status: c.status,
                                note: c.note
                            }))
                        }
                    })
                }
            );
            const nextAction = (payload as any)?.nextAction;
            const summary = nextAction
                ? `Verdict submitted. Next action: ${nextAction}`
                : `Verdict submitted: ${args.action}`;
            return buildToolResult(payload, summary);
        } catch (error) {
            return buildToolError('Failed to submit verdict', error);
        }
    });

    const missing = HAQI_TOOL_NAMES.filter((name) => !registered.has(name));
    if (missing.length > 0) logger.warn(`[hapiMCP] tools in the HAQI registry without a handler: ${missing.join(', ')}`);

    const transport = new StreamableHTTPServerTransport({
        // NOTE: Returning session id here will result in claude
        // sdk spawn to fail with `Invalid Request: Server already initialized`
        sessionIdGenerator: undefined
    });
    await mcp.connect(transport);

    //
    // Create the HTTP server
    //

    const server = createServer(async (req, res) => {
        try {
            // Read the body here to see a tools/list; the transport takes the parsed body instead of the stream.
            if (req.method === 'POST') {
                const chunks: Buffer[] = [];
                for await (const chunk of req) chunks.push(chunk as Buffer);
                const raw = Buffer.concat(chunks).toString('utf8');
                let body: unknown;
                try {
                    body = raw ? JSON.parse(raw) as unknown : undefined;
                } catch {
                    res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null }));
                    return;
                }
                const messages = Array.isArray(body) ? body : [body];
                if (messages.some((message) => (message as { method?: unknown } | undefined)?.method === 'tools/list')) await applyRole();
                await transport.handleRequest(req, res, body);
                return;
            }
            await transport.handleRequest(req, res);
        } catch (error) {
            logger.debug("Error handling request:", error);
            if (!res.headersSent) {
                res.writeHead(500).end();
            }
        }
    });

    const baseUrl = await new Promise<URL>((resolve) => {
        server.listen(0, "127.0.0.1", () => {
            const addr = server.address() as AddressInfo;
            resolve(new URL(`http://127.0.0.1:${addr.port}`));
        });
    });

    return {
        url: baseUrl.toString(),
        toolNames: [...HAQI_TOOL_NAMES],
        stop: () => {
            logger.debug('[hapiMCP] Stopping server');
            mcp.close();
            server.close();
        }
    }
}
