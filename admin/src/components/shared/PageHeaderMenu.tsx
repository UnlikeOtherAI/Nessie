import type { HeaderRenderItem } from './page-header-render-types'
import { Icon } from '../primitives/icons'
import { appDocumentPath } from '../../lib/team-path'

type PageHeaderMenuProps = {
  action: HeaderRenderItem
  onSelect: (id: string, itemId?: string) => void
}

export const PageHeaderMenu = ({ action, onSelect }: PageHeaderMenuProps) => {
  if (action.kind === 'custom') return null
  const entries = action.kind === 'menu' ? action.entries : [{
    kind: 'item' as const, id: action.id, label: action.label, icon: action.icon,
    checked: action.kind === 'toggle' || action.kind === 'focus' ? action.checked : null,
    checkbox: action.kind === 'toggle' || action.kind === 'focus', disabled: action.disabled,
    detail: null, href: action.kind === 'link' ? action.href : null,
    external: action.kind === 'link' && action.external,
  }]
  return <>
    {action.kind === 'menu' && action.menuStyle !== 'sidebar' ? (
      <div className="px-2.5 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-[color:var(--tx3)]">{action.label}</div>
    ) : null}
    {entries.map((item) => {
      if (item.kind === 'separator') return <div aria-hidden="true" className="my-1 border-t border-[color:var(--sep)]" key={item.id} role="separator" />
      if (item.kind === 'note') return <div className="px-2.5 py-1 text-[11px] leading-snug text-[color:var(--tx3)]" key={item.id}>{item.label}</div>
      const disabled = action.disabled || item.disabled
      const className = [
        'admin-page-menu-row flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left',
        action.kind === 'menu' && action.menuStyle === 'sidebar' ? 'admin-page-menu-row-sidebar' : '',
        'text-[color:var(--tx2)] hover:bg-[color:var(--overlay)] hover:text-[color:var(--tx)]',
        item.checked ? 'bg-[color:var(--accent-soft)] text-[color:var(--accent)]' : '',
        action.tone === 'danger' ? 'page-header-action-danger' : '',
        disabled ? 'cursor-not-allowed opacity-50' : '',
      ].join(' ')
      const content = <>
        {action.leading ?? (item.icon ? <Icon name={item.icon} size="sm" /> : null)}
        <span className="min-w-0 flex-1"><span className="block truncate">{item.label}</span>
          {item.detail ? <span className="block text-[10px] leading-snug text-[color:var(--tx3)]">{item.detail}</span> : null}
        </span>
        {action.id === 'alerts' && action.badge !== null && action.badge > 0 ? (
          <span className="rounded-full bg-[color:var(--danger-soft)] px-1.5 text-xs font-semibold text-[color:var(--danger-text)]">
            {action.badge}
          </span>
        ) : null}
        {item.checked ? <Icon name="check" size="sm" /> : null}
      </>
      const select = () => { if (!disabled) onSelect(action.id, action.kind === 'menu' ? item.id : undefined) }
      const role = item.checked === null ? 'menuitem' : item.checkbox ? 'menuitemcheckbox' : 'menuitemradio'
      if (item.href !== null) return <a aria-disabled={disabled} aria-checked={item.checked ?? undefined}
        className={className} href={appDocumentPath(item.href)} key={item.id}
        onClick={(event) => {
          if (disabled || (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)) {
            event.preventDefault()
            select()
          }
        }}
        rel={item.external ? 'noopener' : undefined} role={role} target={item.external ? '_blank' : undefined}>{content}</a>
      return <button aria-checked={item.checked ?? undefined} className={className} disabled={disabled} key={item.id}
        onClick={select} role={role} type="button">{content}</button>
    })}
  </>
}
