import * as React from 'react'
import { cn } from '@/lib/utils'
import { FitText } from './FitText'
import { capsuleEnds } from './capsule'

export interface ChipProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
    /** Filled when chosen (filters, single-choice groups). */
    selected?: boolean
    /** default 32px; sm 24px for links inside a caption line (still a 44px hit area). */
    size?: 'default' | 'sm'
}

/** Pill shortcut / filter / choice. 32px tall; keep rows scrollable or wrapping with 8px gaps. A capsule: an icon at an end nests concentric with it. */
export const Chip = React.forwardRef<HTMLButtonElement, ChipProps>(
    ({ className, selected, size = 'default', type = 'button', children, ...props }, ref) => {
        const text = chipText(children)
        return (
            <button
                ref={ref}
                type={type}
                aria-pressed={selected}
                {...(text !== null ? {} : capsuleEnds(children))}
                className={cn(
                    'capsule inline-flex max-w-full items-center border transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 [-webkit-tap-highlight-color:transparent]',
                    size === 'sm'
                        ? "relative [--cap-h:1.5rem] [--cap-icon:0.75rem] text-caption after:absolute after:-inset-2.5 after:content-['']"
                        : '[--cap-h:2rem] text-footnote',
                    selected
                        ? 'border-[var(--social-primary)] bg-[var(--social-primary)] font-semibold text-[var(--social-primary-fg)]'
                        : 'border-[var(--social-border)] text-[var(--social-fg)] hover:bg-[var(--social-hover)]',
                    className
                )}
                {...props}
            >
                {text !== null ? <FitText kind="label" lines={1} text={text} /> : children}
            </button>
        )
    }
)
Chip.displayName = 'Chip'

/** Text children (`#{tag}` is an array of strings) as one string, so the chip fits it on its line. */
function chipText(children: React.ReactNode): string | null {
    const parts = Array.isArray(children) ? children : [children]
    return parts.every((part) => typeof part === 'string' || typeof part === 'number') ? parts.join('') : null
}
