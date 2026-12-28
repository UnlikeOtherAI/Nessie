import { bindMenuEntry, type EntryBinding } from '../interface/menu-entry'
import { Suspense, useMemo, useState, type ReactNode } from 'react'

import { lazyDoorway, preloadWhenIdle } from '../../../hooks/lazy-doorway'
import { SkeletonBlock } from '../../primitives/Skeleton'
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
import { SidebarMenuCollapse } from './SidebarMenuCollapse'
import { SidebarMenuRowShell } from './SidebarMenuRow'

// Dragging rows into another order needs the drag library, and only a movable
// list does (docs/standards/admin/first-load.md).
const SidebarMenuReorderList = lazyDoorway(() =>
  import('./SidebarMenuReorder').then((module) => module.SidebarMenuReorderList))

/**
 * A movable list is drawn without a press, when its menu is. Asking for the
 * drag library once a menu is up has it there before a person reaches one.
 */
export const preloadSidebarMenuReorder = (): void => preloadWhenIdle(SidebarMenuReorderList)

const domId = (menuId: string, id: string): string =>
  `sidebar-menu-${menuId}-${id.replace(/[^a-zA-Z0-9_-]/gu, '-')}`

const Note = ({
  children,
  binding,
  level,
  role,
  tone,
}: {
  children: ReactNode
  binding: EntryBinding
  level: number
  role?: 'alert' | 'status'
  tone: 'quiet' | 'error'
}) => (
  <p
    className="sidebar-menu-note"
    ref={bindMenuEntry(binding.content, binding.controls)}
    data-menu-depth={level}
    data-menu-item="note"
    data-tone={tone}
    role={role}
  >
    {children}
  </p>
)

type ChildrenViewProps = {
  /** Present when the list hangs under a row: the element its chevron controls. */
  id?: string
  level: number
  /** A group's own rows, under a header. */
  sectioned: boolean
  state: SidebarMenuChildren
}

/**
 * A list in whichever state it is in. Loading, failure and what was found are
 * drawn the same way under every row of every menu, because no surface draws
 * them.
 */
export const SidebarMenuChildrenView = ({ id, level, sectioned, state }: ChildrenViewProps) => {
  // The reorder child's layout effect runs before this enclosing div's ref is
  // attached. Publish the committed node so its registration runs with a root.
  const [element, setElement] = useState<HTMLDivElement | null>(null)
  const root = useMemo(() => ({ current: element }), [element])
  const { menuLabel } = useSidebarMenu()
  if (state.status === 'loading') {
    const items = state.items ?? []
    const shape = listShape(items, { level, sectioned })
    return (
      <div className="sidebar-menu-list" data-level={level} id={id}>
        {items.map((item) => <Item item={item} key={item.id} shape={shape} />)}
        <div aria-label={state.label} className="sidebar-menu-note" data-menu-depth={level} role="status"
          data-menu-item="note" ref={bindMenuEntry({ kind: 'status', depth: level, title: state.label })}>
          <SkeletonBlock className="h-4 w-full" />
        </div>
      </div>
    )
  }
  if (state.status === 'error') {
    const items = state.items ?? []
    const shape = listShape(items, { level, sectioned })
    return (
      <div className="sidebar-menu-list" data-level={level} id={id}>
        {items.map((item) => <Item item={item} key={item.id} shape={shape} />)}
        <Note level={level} role="alert" tone="error" binding={{
          content: { kind: 'error', depth: level, title: state.message },
          controls: [{ role: 'action', label: state.retryLabel, selector: 'button' }],
        }}>
          <span className="min-w-0 flex-1">{state.message}</span>
          <button className="sidebar-menu-retry" onClick={state.onRetry} type="button">
            {state.retryLabel}
          </button>
        </Note>
      </div>
    )
  }

  const shape = listShape(state.items, { level, sectioned })
  const more = state.more
  const reorder = state.reorder
  const renderItem = (item: SidebarMenuItem) => <Item item={item} key={item.id} shape={shape} />
  return (
    <div
      aria-label={reorder ? menuLabel : undefined}
      className="sidebar-menu-list"
      data-leading={shape.leading ? 'true' : undefined}
      data-level={level}
      data-slot={shape.slot ? 'true' : undefined}
      id={id}
      ref={setElement}
    >
      {reorder ? (
        <Suspense
          fallback={state.items.map((item) => item.kind === 'row' && reorder.ids.includes(item.id)
            ? <PendingSortableRow key={item.id} row={item} shape={shape} />
            : renderItem(item))}
        >
          <SidebarMenuReorderList
            items={state.items}
            renderItem={renderItem}
            renderRow={(row, dragHandle) => <Row dragHandle={dragHandle} row={row} shape={shape} />}
            reorder={reorder}
            root={root}
          />
        </Suspense>
      ) : state.items.map(renderItem)}
      {more ? (
        <div
          className="sidebar-menu-row"
          data-disabled={more.busy ? 'true' : undefined}
          data-lead-in-slot={shape.leading ? 'true' : undefined}
          data-menu-depth={level}
          data-menu-item="row"
          data-menu-label={more.label}
          ref={bindMenuEntry({ kind: 'row', depth: level, title: more.label },
            [{ role: 'select', label: more.ariaLabel ?? more.label, selector: 'button', disabled: more.busy }])}
          data-tone="quiet"
        >
          {shape.slot && !shape.leading
            ? <span aria-hidden="true" className="sidebar-menu-disclosure-space" />
            : null}
          {/* aria-disabled and not disabled: a button that disables itself
              under the reader's finger drops focus, and a keyboard reader
              pressing Load more again would find it gone. */}
          <button
            aria-disabled={more.busy || undefined}
            aria-label={more.ariaLabel}
            className="sidebar-menu-press"
            data-menu-part="link"
            data-testid={more.testId}
            onClick={() => {
              if (!more.busy) more.onPress()
            }}
            type="button"
          >
            {shape.leading ? <span className="sidebar-menu-lead" /> : null}
            <span className="sidebar-menu-label" data-menu-part="label">
              <span className="truncate">{more.label}</span>
            </span>
          </button>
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
      {(state) => <SidebarMenuChildrenView id={id} level={level} sectioned={false} state={state} />}
    </Adapter>
  )
}

const rowIsExpanded = (
  row: SidebarMenuRow,
  isExpanded: (id: string, fallback: boolean) => boolean,
): boolean => {
  if (!row.children || !row.expansion) return false
  if (row.expansion.mode === 'open') return true
  if (row.expansion.mode === 'controlled') return row.expansion.expanded
  return isExpanded(row.expansion.id ?? row.id, row.expansion.startsExpanded ?? false)
}

const Row = ({ dragHandle, row, shape }: {
  dragHandle?: ReactNode; row: SidebarMenuRow; shape: SidebarMenuListShape
}) => {
  const { expansion, menuId } = useSidebarMenu()
  const expanded = rowIsExpanded(row, expansion.isExpanded)
  const childrenId = row.childrenDomId ?? domId(menuId, `${row.id}-children`)
  return (
    <div className="sidebar-menu-node">
      <SidebarMenuRowShell
        childrenId={childrenId} dragHandle={dragHandle} expanded={expanded} row={row} shape={shape}
      />
      {row.children ? (
        <SidebarMenuCollapse open={expanded}>
          {expanded ? (
            <div className="sidebar-menu-children" data-parent-slot={shape.slot ? 'true' : undefined}>
              {isSidebarBranch(row.children) ? (
                <Branch branch={row.children} id={childrenId} level={shape.level + 1} />
              ) : (
                <SidebarMenuChildrenView
                  id={childrenId}
                  level={shape.level + 1}
                  sectioned={false}
                  state={row.children}
                />
              )}
            </div>
          ) : null}
        </SidebarMenuCollapse>
      ) : null}
    </div>
  )
}

/**
 * A movable row while the drag library is on its way: the row as it will be
 * drawn, its handle in place and not yet answering, so nothing moves when the
 * list becomes movable.
 */
const PendingSortableRow = ({ row, shape }: { row: SidebarMenuRow; shape: SidebarMenuListShape }) => (
  <div
    className="sidebar-menu-sortable"
    data-sidebar-reorder-disabled={row.disabled ? 'true' : undefined}
    data-sidebar-reorder-id={row.id}
  >
    <Row
      dragHandle={(
        <span aria-hidden="true" className="sidebar-menu-control sidebar-menu-drag-handle">
          <Icon name="grip" size="sm" />
        </span>
      )}
      row={row}
      shape={shape}
    />
  </div>
)

const Fold = ({ fold, shape }: { fold: SidebarMenuFold; shape: SidebarMenuListShape }) => {
  const { expansion, menuId } = useSidebarMenu()
  const open = expansion.isExpanded(fold.id, fold.startsOpen ?? false)
  const childrenId = domId(menuId, `${fold.id}-children`)
  const unread = open ? undefined : fold.unreadWhenCollapsed
  return (
    <div
      className="sidebar-menu-node"
      data-indent-fold={fold.indentChildren ? 'true' : undefined}
      data-testid={fold.testId}
    >
      <button
        aria-controls={childrenId}
        aria-expanded={open}
        className="sidebar-menu-fold"
        data-menu-depth={shape.level}
        data-menu-expanded={String(open)}
        data-menu-item="fold"
        data-menu-label={fold.label}
        ref={bindMenuEntry({ kind: 'fold', depth: shape.level, title: fold.label,
          count: fold.count?.text, countLabel: fold.count?.label, unread: unread?.text,
          unreadLabel: unread?.label, expanded: open },
          [{ role: 'disclosure', label: fold.label }])}
        onClick={() => expansion.toggle(fold.id, open)}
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
        {unread ? (
          <span className="sidebar-menu-unread sidebar-unread-count" data-menu-part="unread">
            <span aria-hidden="true">{unread.text}</span>
            <span className="sr-only">{unread.label}</span>
          </span>
        ) : null}
      </button>
      <SidebarMenuCollapse open={open}>
        {open ? (
          fold.indentChildren ? (
            <div className="sidebar-menu-children" data-parent-slot={shape.slot ? 'true' : undefined}>
              <SidebarMenuChildrenView
                id={childrenId} level={shape.level + 1} sectioned={false} state={fold.children}
              />
            </div>
          ) : (
            // Its rows start where the rows beside it do, never left of its own chevron.
            <SidebarMenuChildrenView id={childrenId} level={shape.level} sectioned={shape.slot} state={fold.children} />
          )
        ) : null}
      </SidebarMenuCollapse>
      {!open && fold.staysWhenCollapsed?.length ? (
        <SidebarMenuChildrenView id={`${childrenId}-stay`} level={shape.level} sectioned={shape.slot}
          state={{ items: fold.staysWhenCollapsed, status: 'ready' }} />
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
          ref={bindMenuEntry({ kind: 'heading', depth: shape.level, title: item.label })}
        >
          {item.label}
        </div>
      )
    case 'note':
      return (
        <Note level={shape.level} role={item.tone === 'error' ? 'alert' : undefined} tone={item.tone} binding={{
          content: { kind: item.tone === 'error' ? 'error' : 'note', depth: shape.level, title: item.text },
          controls: item.action ? [{ role: 'action', label: item.action.label, selector: 'button' }] : [],
        }}>
          <span className="min-w-0 flex-1">{item.text}</span>
          {item.action ? (
            <button className="sidebar-menu-retry" onClick={item.action.onPress} type="button">
              {item.action.label}
            </button>
          ) : null}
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
