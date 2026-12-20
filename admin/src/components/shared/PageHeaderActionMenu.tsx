import type { KeyboardEvent, RefObject } from 'react'
import { Popover, type PopoverLayer } from '../overlays/Popover'
import type { PopoverPlacement } from '../../lib/popover-placement'
import { PageHeaderMenu } from './PageHeaderMenu'
import type { HeaderRenderItem } from './page-header-render-types'

type Props = {
  actions: HeaderRenderItem[]
  anchorRef: RefObject<HTMLElement | null>
  className?: string
  id?: string
  label: string
  layer?: PopoverLayer
  onClose: () => void
  onSelect: (id: string, itemId?: string) => void
  open: boolean
  placement: PopoverPlacement
}

/** One menu surface for web headers and native header buttons. */
export const PageHeaderActionMenu = ({ actions, className, onSelect, onClose, ...props }: Props) => {
  const sidebar = actions.length === 1 && actions[0]?.kind === 'menu' && actions[0].menuStyle === 'sidebar'
  const handleKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      props.anchorRef.current?.focus()
      onClose()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      '[role^="menuitem"]:not(:disabled):not([aria-disabled="true"])',
    ))
    if (!items.length) return
    event.preventDefault()
    const current = items.indexOf(document.activeElement as HTMLElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    items[next]?.focus()
  }
  return <Popover {...props} onClose={onClose} onKeyDown={handleKeys} role="menu"
    className={[className, sidebar
      ? 'overflow-y-auto w-[220px] rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] p-1.5 shadow-lg'
      : 'overflow-y-auto min-w-52 rounded-lg border border-[color:var(--sep)] bg-[color:var(--main)] p-1 shadow-lg']
      .filter(Boolean).join(' ')}>
    {actions.map((action, index) => <div key={action.id}>
      <PageHeaderMenu action={action} onSelect={onSelect} />
      {index < actions.length - 1 ? <div aria-hidden="true" className="my-1 border-t border-[color:var(--sep)]" /> : null}
    </div>)}
  </Popover>
}
