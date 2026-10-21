import { useId, useRef } from 'react'

import { Popover } from '../../overlays/Popover'
import { Icon, type IconName } from '../../primitives/icons'
import { useSidebarMenu } from './context'
import type { SidebarMenuAction } from './model'

type SidebarRowMenuProps = {
  /** The trigger's mark: a row's "⋯", or a header's "+" when the plus offers more than one thing. */
  icon?: IconName
  items: SidebarMenuAction[]
  label: string
  rowId: string
}

/**
 * The same "⋯", for a row whose menu the host draws itself (the Finder's
 * context menu, which a tree row shares with a column row): the press hands
 * the button over so the host anchors its menu on it.
 */
export const SidebarRowMenuTrigger = ({ label, onOpen }: { label: string; onOpen: (button: HTMLElement) => void }) => (
  <button
    aria-haspopup="menu"
    aria-label={label}
    className="sidebar-menu-control sidebar-menu-more"
    data-menu-part="menu"
    onClick={(event) => onOpen(event.currentTarget)}
    type="button"
  >
    <Icon name="ellipsis" size="md" />
  </button>
)

/**
 * A row's "⋯": the admin's one anchored overlay, so it has Escape, outside
 * press, a flip near the window's edge and, on a phone, Back, without this
 * file writing any of them. Which row's menu is open is the menu's to know —
 * one at a time — so opening a second closes the first.
 */
export const SidebarRowMenu = ({ icon = 'ellipsis', items, label, rowId }: SidebarRowMenuProps) => {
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
        className={icon === 'ellipsis' ? 'sidebar-menu-control sidebar-menu-more' : 'sidebar-menu-control'}
        data-menu-part="menu"
        data-open={open ? 'true' : undefined}
        onClick={() => setOpenMenuRowId(open ? null : rowId)}
        ref={triggerRef}
        title={icon === 'ellipsis' ? undefined : label}
        type="button"
      >
        <Icon name={icon} size={icon === 'ellipsis' ? 'md' : 'sm'} />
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
