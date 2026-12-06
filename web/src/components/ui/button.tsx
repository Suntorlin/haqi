import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'
import { capsuleEnds, capsuleEndsOfSlot } from './capsule'

/**
 * The one button. A capsule, 44px tall by default (Apple HIG touch target); `sm` is the dense
 * 36px size for desktop toolbars and table rows; `xs` is 28px inside content, padded to a 44px hit area.
 * One primary (filled) button per view. Height, insets and gap come from `.capsule` (`--cap-h`): an
 * icon at either end nests concentric with the round end; set a size with `[--cap-h:…]`, not h-/px-.
 */
export const buttonVariants = cva(
    'capsule inline-flex shrink-0 items-center justify-center whitespace-nowrap font-semibold transition-[background-color,opacity,transform] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--social-fg-subtle)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--social-surface)] disabled:pointer-events-none disabled:opacity-40 [-webkit-tap-highlight-color:transparent]',
    {
        variants: {
            variant: {
                default: 'bg-[var(--social-primary)] text-[var(--social-primary-fg)] hover:opacity-90',
                secondary: 'bg-[var(--social-muted)] text-[var(--social-fg)] hover:bg-[var(--social-border)]',
                outline: 'border border-[var(--social-border)] bg-transparent text-[var(--social-fg)] hover:bg-[var(--social-hover)]',
                ghost: 'bg-transparent text-[var(--social-fg-muted)] hover:bg-[var(--social-muted)] hover:text-[var(--social-fg)]',
                destructive: 'bg-[var(--social-danger)] text-[var(--social-on-accent)] hover:opacity-90'
            },
            size: {
                default: '[--cap-h:2.75rem] text-body',
                sm: '[--cap-h:2.25rem] text-footnote',
                // Inline in content (voice strip, process list): 28px visual, still a 44px hit area.
                xs: "relative [--cap-h:1.75rem] text-footnote after:absolute after:-inset-2 after:content-['']",
                lg: '[--cap-h:3rem] text-headline'
            }
        },
        defaultVariants: {
            variant: 'default',
            size: 'default'
        }
    }
)

export interface ButtonProps
    extends React.ButtonHTMLAttributes<HTMLButtonElement>,
        VariantProps<typeof buttonVariants> {
    asChild?: boolean
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
    ({ className, variant, size, asChild = false, ...props }, ref) => {
        const Comp = asChild ? Slot : 'button'
        const ends = asChild ? capsuleEndsOfSlot(props.children) : capsuleEnds(props.children)
        return (
            <Comp
                className={cn(buttonVariants({ variant, size, className }))}
                ref={ref}
                {...ends}
                {...props}
            />
        )
    }
)
Button.displayName = 'Button'
