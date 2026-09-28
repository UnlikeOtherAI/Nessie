import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { Icon } from '../../primitives/icons'
import { listShape, type SidebarMenuListShape, useSidebarMenu } from './context'
import {
  isSidebarBranch,
  type SidebarMenuBranch,
  type SidebarMenuChildren,
  type SidebarMenuFold,
  type SidebarMenuItem,
  type SidebarMenuRow,
} from './model'
import { SidebarMenuRowShell } from './SidebarMenuRow'

const domId = (menuId: string, id: string): string =>
  `sidebar-menu-${menuId}-${id.replace(/[^a-zA-Z0-9_-]/gu, '-')}`

const Note = ({
  children,
  level,
  role,
  tone,
}: {
  children: ReactNode
  level: number
  role?: 'alert' | 'status'
  tone: 'quiet' | 'error'
}) => (
  <p
    className="sidebar-menu-note"
    data-menu-depth={level}
    data-menu-item="note"
    data-tone={tone}
    role={role}
  >
    {children}
  </p>
)

type ChildrenViewProps = {
  children: SidebarMenuChildren
  /** Present when the list hangs under a row: the element its chevron controls. */
  id?: string
  level: number
  /** A group's own rows, under a header. */
  sectioned: boolean
}

/**
 * A list in whichever state it is in. Loading, failure and what was found are
 * drawn the same way under every row of every menu, because no surface draws
 * them.
 */
export const SidebarMenuChildrenView = ({ children, id, level, sectioned }: ChildrenViewProps) => {
  if (children.status === 'loading') {
    return (
      <div className="sidebar-menu-list" data-level={level} id={id}>
        <Note level={level} role="status" tone="quiet">{children.label}</Note>
      </div>
    )
  }
  if (children.status === 'error') {
    return (
      <div className="sidebar-menu-list" data-level={level} id={id}>
        <Note level={level} role="alert" tone="error">
          <span className="min-w-0 flex-1">{children.message}</span>
          <button className="sidebar-menu-retry" onClick={children.onRetry} type="button">
            {children.retryLabel}
          </button>
        </Note>
      </div>
    )
  }

  const shape = listShape(children.items, { level, sectioned })
  return (
    <div
      className="sidebar-menu-list"
      data-leading={shape.leading ? 'true' : undefined}
      data-level={level}
      data-slot={shape.slot ? 'true' : undefined}
      id={id}
    >
      {children.items.map((item) => <Item item={item} key={item.id} shape={shape} />)}
      {children.more ? (
        <div
          className="sidebar-menu-row"
          data-menu-depth={level}
          data-menu-item="row"
          data-menu-label={children.more.label}
          data-tone="quiet"
        >
          {shape.slot ? <span aria-hidden="true" className="sidebar-menu-disclosure-space" /> : null}
          <Link
            className="sidebar-menu-press admin-sb-item"
            data-menu-part="link"
            data-testid={children.more.testId}
            to={children.more.to}
          >
            {shape.leading ? <span className="sidebar-menu-lead" /> : null}
            <span className="sidebar-menu-label" data-menu-part="label">
              <span className="truncate">{children.more.label}</span>
            </span>
          </Link>
        </div>
      ) : null}
    </div>
  )
}

/** Mounted while its row is open, which is what makes opening the row fetch. */
const Branch = ({ branch, id, level }: { branch: SidebarMenuBranch; id: string; level: number }) => {
  const Adapter = branch.adapter
  return (
    <Adapter params={branch.params}>
      {(state) => (
        <SidebarMenuChildrenView id={id} level={level} sectioned={false}>{state}</SidebarMenuChildrenView>
      )}
    </Adapter>
  )
}

const rowIsExpanded = (row: SidebarMenuRow, isExpanded: (id: string) => boolean): boolean => {
  if (!row.children || !row.expansion) return false
  if (row.expansion.mode === 'open') return true
  if (row.expansion.mode === 'controlled') return row.expansion.expanded
  return isExpanded(row.id)
}

const Row = ({ row, shape }: { row: SidebarMenuRow; shape: SidebarMenuListShape }) => {
  const { expansion, menuId } = useSidebarMenu()
  const expanded = rowIsExpanded(row, expansion.isExpanded)
  const childrenId = domId(menuId, `${row.id}-children`)
  return (
    <div className="sidebar-menu-node">
      <SidebarMenuRowShell childrenId={childrenId} expanded={expanded} row={row} shape={shape} />
      {expanded && row.children ? (
        <div className="sidebar-menu-children" data-parent-slot={shape.slot ? 'true' : undefined}>
          {isSidebarBranch(row.children) ? (
            <Branch branch={row.children} id={childrenId} level={shape.level + 1} />
          ) : (
            <SidebarMenuChildrenView id={childrenId} level={shape.level + 1} sectioned={false}>
              {row.children}
            </SidebarMenuChildrenView>
          )}
        </div>
      ) : null}
    </div>
  )
}

const Fold = ({ fold, shape }: { fold: SidebarMenuFold; shape: SidebarMenuListShape }) => {
  const { expansion, menuId } = useSidebarMenu()
  const open = expansion.isExpanded(fold.id)
  const childrenId = domId(menuId, `${fold.id}-children`)
  return (
    <div className="sidebar-menu-node" data-testid={fold.testId}>
      <button
        aria-controls={childrenId}
        aria-expanded={open}
        className="sidebar-menu-fold"
        data-menu-depth={shape.level}
        data-menu-expanded={String(open)}
        data-menu-item="fold"
        data-menu-label={fold.label}
        onClick={() => expansion.toggle(fold.id)}
        type="button"
      >
        <Icon className="sidebar-menu-chevron" name="chevronDown" size="xs" />
        <span className="sidebar-menu-label" data-menu-part="label">
          <span className="truncate">{fold.label}</span>
        </span>
        {fold.count ? (
          <span className="sidebar-menu-count" data-menu-part="count" title={fold.count.label}>
            <span aria-hidden="true">{fold.count.text}</span>
            <span className="sr-only">{fold.count.label}</span>
          </span>
        ) : null}
      </button>
      {open ? (
        <SidebarMenuChildrenView id={childrenId} level={shape.level} sectioned={false}>
          {fold.children}
        </SidebarMenuChildrenView>
      ) : null}
    </div>
  )
}

const Item = ({ item, shape }: { item: SidebarMenuItem; shape: SidebarMenuListShape }) => {
  switch (item.kind) {
    case 'row':
      return <Row row={item} shape={shape} />
    case 'fold':
      return <Fold fold={item} shape={shape} />
    case 'heading':
      return (
        <div
          className="sidebar-menu-heading"
          data-menu-depth={shape.level}
          data-menu-item="heading"
          data-menu-label={item.label}
        >
          {item.label}
        </div>
      )
    case 'note':
      return (
        <Note level={shape.level} role={item.tone === 'error' ? 'alert' : undefined} tone={item.tone}>
          {item.text}
        </Note>
      )
    case 'field':
      return (
        <div className="sidebar-menu-field" data-menu-depth={shape.level} data-menu-item="field">
          {item.render()}
        </div>
      )
  }
}
