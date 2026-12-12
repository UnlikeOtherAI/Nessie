import { useRef, useState } from 'react'
import { ContextMenu, type ContextMenuItem } from '../overlays/ContextMenu'
import type { PopoverPlacement } from '../overlays/placePopover'
import { Icon, type IconName } from '../primitives/icons'

export type ActionMenuButtonProps = {
  className?: string
  disabled?: boolean
  icon?: IconName
  items: ContextMenuItem[]
  label: string
  placement?: PopoverPlacement
}

/**
 * Standard compact action-menu trigger button backed by the shared
 * {@link ContextMenu} overlay (keyboard navigation, mobile sheet, focus restore).
 */
export const ActionMenuButton = ({
  className = 'admin-button admin-button-secondary admin-button-compact',
  disabled = false,
  icon = 'ellipsis',
  items,
  label,
  placement = 'bottom-end',
}: ActionMenuButtonProps) => {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        ref={triggerRef}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={label}
        className={className}
        disabled={disabled || items.length === 0}
        onClick={() => setOpen((current) => !current)}
        title={label}
        type="button"
      >
        <Icon name={icon} size="sm" />
      </button>
      {open ? (
        <ContextMenu
          anchor={{ kind: 'element', ref: triggerRef }}
          items={items}
          label={label}
          onClose={() => setOpen(false)}
          placement={placement}
          returnFocusRef={triggerRef}
        />
      ) : null}
    </>
  )
}
