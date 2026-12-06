/**
 * Pure helpers for the report tools: change one "## " part of a report, and find local files a report links
 * as images, so the tool can upload them.
 */

/** Replace the "## <section>" part (up to the next "## ") with `markdown`; keeps the heading when `markdown` has none. */
export function replaceMarkdownSection(current: string, section: string, markdown: string): string {
    const lines = current.split('\n')
    const name = section.replace(/^#+\s*/, '').trim()
    const start = lines.findIndex((line) => /^##\s/.test(line) && line.replace(/^##\s+/, '').trim().startsWith(name))
    if (start < 0) {
        const parts = lines.filter((line) => /^##\s/.test(line)).map((line) => line.replace(/^##\s+/, '').trim())
        throw new Error(`No "## ${name}" part. Parts: ${parts.join(' | ') || '(none)'}`)
    }
    let end = lines.findIndex((line, index) => index > start && /^##\s/.test(line))
    if (end < 0) end = lines.length
    const body = /^##\s/.test(markdown.trimStart()) ? markdown.trim() : `${lines[start]}\n\n${markdown.trim()}`
    const tail = lines.slice(end)
    return [...lines.slice(0, start), body, ...(tail.length ? ['', ...tail] : [])].join('\n').replace(/\n{3,}/g, '\n\n')
}

/** Images and players that point at a local file: ![caption](/abs/path), (file:///...) or (~/...). */
export function localMediaLinks(markdown: string): Array<{ whole: string; caption: string; path: string }> {
    return [...markdown.matchAll(/!\[([^\]]*)\]\((file:\/\/[^)\s]+|\/[^)\s]+|~\/[^)\s]+)\)/g)]
        .filter((match) => !match[2]!.startsWith('/share/') && !match[2]!.startsWith('/api/'))
        .map((match) => ({ whole: match[0], caption: match[1] ?? '', path: match[2]! }))
}
