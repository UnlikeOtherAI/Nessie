import { useId, useRef } from 'react'

import { Popover } from '../../overlays/Popover'
import { Icon } from '../../primitives/icons'
import { useSidebarMenu } from './context'
import type { SidebarMenuAction } from './model'

type SidebarRowMenuProps = {
  items: SidebarMenuAction[]
  label: string
  rowId: string
}

/**
 * A row's "⋯": the admin's one anchored overlay, so it has Escape, outside
 * press, a flip near the window's edge and, on a phone, Back, without this
 * file writing any of them. Which row's menu is open is the menu's to know —
 * one at a time — so opening a second closes the first.
 */
export const SidebarRowMenu = ({ items, label, rowId }: SidebarRowMenuProps) => {
  const { openMenuRowId, setOpenMenuRowId } = useSidebarMenu()
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const panelId = useId()
  const open = openMenuRowId === rowId
  const close = () => setOpenMenuRowId(null)

  return (
    <>
      <button
        aria-controls={open ? panelId : undefined}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={label}
        className="sidebar-menu-control sidebar-menu-more"
        data-menu-part="menu"
        data-open={open ? 'true' : undefined}
        onClick={() => setOpenMenuRowId(open ? null : rowId)}
        ref={triggerRef}
        type="button"
      >
        <Icon name="ellipsis" />
      </button>
      <Popover
        anchorRef={triggerRef}
        className="sidebar-menu-popover"
        id={panelId}
        label={label}
        onClose={close}
        open={open}
        placement="bottom-start"
        role="menu"
      >
        {items.map((item) => (
          <button
            className="sidebar-menu-popover-item"
            data-tone={item.tone === 'danger' ? 'danger' : undefined}
            disabled={item.disabled}
            key={item.id}
            onClick={() => {
              close()
              item.onPress()
            }}
            role="menuitem"
            type="button"
          >
            <Icon name={item.icon} />
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
          </button>
        ))}
      </Popover>
    </>
  )
}
