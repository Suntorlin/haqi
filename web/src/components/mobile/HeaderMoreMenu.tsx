import { useRef, useState, type ReactNode } from 'react'
import { ContextMenu, ContextMenuItem } from '@/components/mobile/ContextMenu'
import { MoreHorizontalIcon } from '@/components/mobile/icons'
import { IconButton } from '@/components/ui/IconButton'
import { useIsMobileLayout } from '@/hooks/useIsMobileLayout'

export type HeaderMenuItem = {
    key: string
    label: string
    icon?: ReactNode
    onSelect: () => void
    destructive?: boolean
    disabled?: boolean
}

/**
 * The "more" button at the right end of a page header (SubPageHeader on phones, DesktopPaneHeader on
 * desktop). A page puts all of its actions on the object here, so every detail page has them in the same
 * place. Same button sizes as the chat header's info button.
 */
export function HeaderMoreMenu(props: {
    label: string
    items: HeaderMenuItem[]
    /**
     * `page`: in a top-level page header (MobilePageHeader), the same button as the other pages' "more" there
     * (memory page): 44 wide, 24px icon, default ink. `pane` (default): the smaller detail pane header button.
     */
    placement?: 'pane' | 'page'
}) {
    const isMobile = useIsMobileLayout()
    const page = props.placement === 'page'
    const buttonRef = useRef<HTMLButtonElement | null>(null)
    const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null)
    const items = props.items
    if (items.length === 0) return null

    const openMenu = () => {
        const rect = buttonRef.current?.getBoundingClientRect()
        setAnchor(rect ? { x: rect.left + rect.width / 2, y: rect.bottom } : { x: window.innerWidth - 24, y: 64 })
    }

    return (
        <>
            <IconButton
                ref={buttonRef}
                size={isMobile || page ? undefined : 'sm'}
                label={props.label}
                onClick={openMenu}
                aria-haspopup="menu"
                aria-expanded={anchor !== null}
                className={isMobile && !page ? 'text-[var(--social-fg)]' : undefined}
            >
                <MoreHorizontalIcon className={isMobile || page ? 'h-6 w-6' : 'h-[21px] w-[21px]'} />
            </IconButton>
            <ContextMenu open={anchor !== null} anchorPoint={anchor ?? { x: 0, y: 0 }} onClose={() => setAnchor(null)} label={props.label}>
                {items.map((item) => (
                    <ContextMenuItem
                        key={item.key}
                        icon={item.icon}
                        label={item.label}
                        destructive={item.destructive}
                        disabled={item.disabled}
                        onSelect={() => {
                            setAnchor(null)
                            item.onSelect()
                        }}
                    />
                ))}
            </ContextMenu>
        </>
    )
}
