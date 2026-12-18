import { useRef, type RefObject } from 'react'
import { ContextMenu, type ContextMenuItem } from '../overlays/ContextMenu'
import type { PopoverPlacement } from '../../lib/popover-placement'
import { useContextMenu } from '../overlays/useContextMenu'
import { Icon, type IconName } from '../primitives/icons'

export type ActionMenuButtonProps = {
  className?: string
  disabled?: boolean
  icon?: IconName
  iconSize?: 'xs' | 'sm' | 'md' | 'lg'
  items: ContextMenuItem[]
  label: string
  layer?: 'popover' | 'modal'
  placement?: PopoverPlacement
  privateContent?: boolean
  controller?: ReturnType<typeof useContextMenu>
  returnFocusRef?: RefObject<HTMLElement | null>
  onOpen?: (button: HTMLButtonElement) => void
}

/**
 * Standard compact action-menu trigger button backed by the shared
 * {@link ContextMenu} overlay (keyboard navigation, mobile sheet, focus restore).
 */
export const ActionMenuButton = ({
  className = 'admin-button admin-button-secondary admin-button-compact',
  disabled = false,
  icon = 'ellipsis',
  iconSize = 'sm',
  items,
  label,
  layer = 'popover',
  placement = 'bottom-end',
  privateContent,
  controller,
  returnFocusRef,
  onOpen,
}: ActionMenuButtonProps) => {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const internal = useContextMenu()
  const menu = controller ?? internal

  return (
    <>
      <button
        ref={triggerRef}
        aria-expanded={menu.anchor !== null}
        aria-haspopup="menu"
        aria-label={label}
        className={className}
        disabled={disabled || items.length === 0}
        onClick={(event) => {
          event.stopPropagation()
          onOpen?.(event.currentTarget)
          menu.openFor(event.currentTarget)
        }}
        title={label}
        type="button"
      >
        <Icon name={icon} size={iconSize} />
      </button>
      <ContextMenu
        anchor={menu.anchor}
        items={items}
        label={label}
        layer={layer}
        onClose={menu.close}
        placement={placement}
        privateContent={privateContent}
        returnFocusRef={returnFocusRef ?? triggerRef}
      />
    </>
  )
}
