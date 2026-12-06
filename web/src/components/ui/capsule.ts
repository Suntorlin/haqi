import { Children, Fragment, isValidElement, type ReactNode } from 'react'
import { FitText } from './FitText'

/**
 * Capsule geometry (web/DESIGN.md 2.5b). A capsule is a pill whose ends are half circles of radius h/2.
 * - An icon at an end sits concentric with that half circle: inset (h - icon) / 2, the same as top and bottom.
 * - Text at an end keeps the text inset (0.4375h; 0.3125h for `capsule-dense`), because a line of text has
 *   no round shape to nest in the end.
 * The `.capsule` rules in index.css do the maths from `--cap-h` / `--cap-icon`; the component only says
 * what is at each end with `data-lead` / `data-trail`.
 */
export type CapsuleEnds = { 'data-lead'?: 'icon'; 'data-trail'?: 'icon' }

/** Tag names that hold text. Any other element (an svg, an icon component, a spinner, a dot) is an icon. */
const TEXT_TAGS = new Set(['span', 'strong', 'em', 'b', 'i', 'small', 'kbd', 'code', 'abbr', 'time', 'bdi'])

type Edge = 'text' | 'icon'

function flatten(children: ReactNode): ReactNode[] {
    const out: ReactNode[] = []
    Children.forEach(children, (child) => {
        if (child === null || child === undefined || typeof child === 'boolean') return
        if (typeof child === 'string' && child.trim() === '') return
        if (isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment) {
            out.push(...flatten(child.props.children))
            return
        }
        out.push(child)
    })
    return out
}

function edgeOf(node: ReactNode): Edge {
    if (typeof node === 'string' || typeof node === 'number') return 'text'
    if (!isValidElement<Record<string, unknown>>(node)) return 'text'
    // Explicit marker wins: <span data-capsule="icon"> for a dot or emoji, data-capsule="text" for a custom label.
    const marker = node.props['data-capsule']
    if (marker === 'icon' || marker === 'text') return marker
    if (node.type === FitText) return 'text'
    if (typeof node.type === 'string') return TEXT_TAGS.has(node.type) ? 'text' : 'icon'
    return 'icon'
}

/** What sits at each end of a capsule's content, as the data attributes `.capsule` reads. */
export function capsuleEnds(children: ReactNode): CapsuleEnds {
    const nodes = flatten(children)
    if (nodes.length === 0) return {}
    const ends: CapsuleEnds = {}
    if (edgeOf(nodes[0]) === 'icon') ends['data-lead'] = 'icon'
    if (edgeOf(nodes[nodes.length - 1]) === 'icon') ends['data-trail'] = 'icon'
    return ends
}

/** For `asChild` buttons: the ends of the one child's own content (a router Link around icon + text). */
export function capsuleEndsOfSlot(children: ReactNode): CapsuleEnds {
    const only = flatten(children)
    if (only.length === 1 && isValidElement<{ children?: ReactNode }>(only[0])) return capsuleEnds(only[0].props.children)
    return capsuleEnds(children)
}
