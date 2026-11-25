import type { PointerEvent, ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { prewarmRowHandlers } from '../../../navigation/prewarm'
import { Icon, type IconName } from '../../primitives/icons'
import { sidebarAriaCurrent } from '../row-a11y'
import { rowHasDisclosure, rowHasStartDisclosure, type SidebarMenuListShape, useSidebarMenu } from './context'
import type { SidebarMenuAction, SidebarMenuRow } from './model'
import { useContextAction } from '../../overlays/useContextAction'
import { SidebarRowMenu, SidebarRowMenuTrigger } from './SidebarRowMenu'

type SidebarMenuRowShellProps = {
  /** The element the row's children are drawn in, when it has any. */
  childrenId: string
  expanded: boolean
  dragHandle?: ReactNode
  row: SidebarMenuRow
  shape: SidebarMenuListShape
}

const isNamedIcon = (leading: SidebarMenuRow['leading']): leading is { icon: IconName } =>
  typeof leading === 'object' && leading !== null && 'icon' in leading
  && typeof (leading as { icon: unknown }).icon === 'string'

const Leading = ({ leading, touch }: { leading: SidebarMenuRow['leading']; touch: boolean }) => (
  <span className="sidebar-menu-lead">
    {isNamedIcon(leading)
      ? <Icon name={leading.icon} size={touch ? 'lg' : 'md'} />
      : (leading as ReactNode)}
  </span>
)

const InlineAction = ({ action }: { action: SidebarMenuAction }) => (
  <button
    aria-label={action.label}
    className="sidebar-menu-control"
    data-menu-part="action"
    disabled={action.disabled}
    onClick={() => action.onPress()}
    title={action.label}
    type="button"
  >
    <Icon name={action.icon} size="sm" />
  </button>
)

/**
 * One row: a container that is not itself pressable, holding its controls
 * side by side — the chevron, the link or button that is the row, the star,
 * its inline actions and its "⋯". No control sits inside another, so each is
 * reached by Tab and pressed without pressing the row.
 *
 * What the row holds is said on the container in `data-menu-*`, which is what
 * `admin/e2e/sidebar-menus` reads to tell that a menu still holds what it
 * held before it was drawn here.
 */
export const SidebarMenuRowShell = ({ childrenId, dragHandle, expanded, row, shape }: SidebarMenuRowShellProps) => {
  const { expansion, prewarm, starActionsInMenu, touch } = useSidebarMenu()
  const contextAction = useContextAction(row.label, row.contextAction)
  const hasDisclosure = rowHasDisclosure(row)
  const startDisclosure = rowHasStartDisclosure(row)
  // A row with nothing under it, in a list whose rows carry a mark, draws its
  // mark where a chevron would stand, rather than after an empty one.
  const title = row.tone === 'title'
  const leadInSlot = shape.leading && !startDisclosure && !title
  const current = row.selection === 'current'
  const unread = (row.unread ?? 0) > 0
  // Starred already names the state. Keep its removal action in the row menu.
  const starInMenu = starActionsInMenu && (!row.menu || 'items' in row.menu)
  const menu = starInMenu && row.star ? {
    items: [
      ...(row.menu && 'items' in row.menu ? row.menu.items : []),
      { icon: 'star' as const, id: 'toggle-star', label: row.star.label, onPress: row.star.onToggle },
    ],
    label: row.menu?.label ?? row.star.label,
  } : row.menu

  const toggle = () => {
    if (row.expansion?.mode === 'toggle') expansion.toggle(row.expansion.id ?? row.id, expanded)
    if (row.expansion?.mode === 'controlled') row.expansion.onToggle?.()
  }
  const labels = row.expansion && row.expansion.mode !== 'open' ? row.expansion.labels : undefined

  const content = (
    <>
      {shape.leading && !title ? <Leading leading={row.leading} touch={touch} /> : null}
      <span className="sidebar-menu-label" data-menu-part="label">
        {row.labelNode ?? <span className="truncate">{row.label}</span>}
        {row.hint ? <span className="sidebar-menu-hint">{row.hint}</span> : null}
        {row.labelSuffix}
      </span>
      {row.count ? (
        <span className="sidebar-menu-count" data-menu-part="count" title={row.count.label}>
          <span aria-hidden="true">{row.count.text}</span>
          <span className="sr-only">{row.count.label}</span>
        </span>
      ) : null}
      {unread ? (
        <span className="sidebar-menu-unread sidebar-unread-count" data-menu-part="unread">
          {row.unread}
        </span>
      ) : null}
      {row.badge && row.badge.count > 0 ? (
        <span
          className="sidebar-menu-badge"
          data-menu-part="badge"
          data-testid={row.badge.testId}
          title={row.badge.label}
        >
          <span aria-hidden={Boolean(row.badge.label)}>{row.badge.count}</span>
          {row.badge.label ? <span className="sr-only">{row.badge.label}</span> : null}
        </span>
      ) : null}
      {row.trailing}
    </>
  )

  const prewarmHandlers = row.prewarm ? prewarmRowHandlers(prewarm, row.prewarm) : undefined
  const gestures = contextAction.gestures ?? row.gestures
  const pressProps = {
    ...gestures,
    ...row.data,
    'aria-current': sidebarAriaCurrent(current),
    'aria-label': row.ariaLabel,
    className: 'sidebar-menu-press',
    'data-menu-part': 'link',
    'data-testid': row.testId,
    title: row.title,
    ...prewarmHandlers,
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      gestures?.onPointerDown?.(event)
      prewarmHandlers?.onPointerDown?.()
    },
  }

  const disclosure = (
    <button
      aria-controls={childrenId}
      aria-expanded={expanded}
      aria-label={expanded ? labels?.collapse : labels?.expand}
      className="sidebar-menu-disclosure"
      data-menu-part="disclosure"
      onClick={toggle}
      type="button"
    >
      <Icon name="chevronDown" size="xs" />
    </button>
  )

  return (
    <div
      className="sidebar-menu-row"
      data-disabled={row.disabled ? 'true' : undefined}
      data-emphasis={row.emphasis}
      data-lead-in-slot={leadInSlot ? 'true' : undefined}
      data-menu-depth={shape.level}
      data-menu-expanded={hasDisclosure ? String(expanded) : undefined}
      data-menu-item="row"
      data-menu-label={row.hint ? `${row.label} ${row.hint}` : row.label}
      data-menu-state={row.selection}
      data-tone={row.tone === 'quiet' || title ? row.tone : undefined}
      data-unread={unread ? 'true' : undefined}
    >
      {startDisclosure ? disclosure : shape.slot && !leadInSlot && !title ? (
        <span aria-hidden="true" className="sidebar-menu-disclosure-space" />
      ) : null}
      {row.to !== undefined && !row.disabled ? (
        <Link {...pressProps} replace={row.replace} to={row.to}>{content}</Link>
      ) : (
        <button {...pressProps} disabled={row.disabled} onClick={row.onSelect} type="button">
          {content}
        </button>
      )}
      {row.star && !starInMenu ? (
        <button
          aria-label={row.star.label}
          aria-pressed={row.star.starred}
          className="sidebar-menu-control sidebar-menu-star"
          data-menu-part="star"
          onClick={() => row.star?.onToggle()}
          title={row.star.label}
          type="button"
        >
          <Icon filled={row.star.starred} name="star" size="sm" />
        </button>
      ) : null}
      {row.actions?.map((action) => <InlineAction action={action} key={action.id} />)}
      {menu ? (
        'items' in menu
          ? <SidebarRowMenu items={menu.items} label={menu.label} rowId={row.id} />
          : <SidebarRowMenuTrigger label={menu.label} onOpen={menu.onOpen} />
      ) : null}
      {contextAction.menu}
      {dragHandle}
      {hasDisclosure && !startDisclosure ? disclosure : null}
    </div>
  )
}
