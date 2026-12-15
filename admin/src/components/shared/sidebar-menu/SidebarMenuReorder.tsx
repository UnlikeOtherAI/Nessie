import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import {
  arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useLayoutEffect, type ReactNode, type RefObject } from 'react'
import { menuReorders } from '../interface/menu-entry'

import { Icon } from '../../primitives/icons'
import type { SidebarMenuItem, SidebarMenuReorder as Reorder, SidebarMenuRow } from './model'
import { useSidebarReorderSiteAgent } from './useSidebarReorderSiteAgent'

const SidebarMenuReorder = ({
  children, labels, reorder, root, disabledIds,
}: { children: ReactNode; labels: Map<string, string>; reorder: Reorder
  root: RefObject<HTMLDivElement | null>; disabledIds: string[] }) => {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const announce = (id: string | number, overId: string | number = id) =>
    reorder.announcement(labels.get(String(id)) ?? '', reorder.ids.indexOf(String(overId)) + 1, reorder.ids.length)
  const move = (fromId: string, toId: string) => {
    const from = reorder.ids.indexOf(fromId), to = reorder.ids.indexOf(toId)
    if (from < 0 || to < 0 || from === to || disabledIds.includes(fromId) || disabledIds.includes(toId)) return false
    reorder.onReorder(arrayMove(reorder.ids, from, to))
    return true
  }
  const available = reorder.ids.filter((id) => !disabledIds.includes(id))
  const describe = (rowId: string) => {
    const current = available.indexOf(rowId)
    const label = labels.get(rowId)
    if (current < 0 || !label || !reorder.moveLabels) return undefined
    const above = available[current - 1], below = available[current + 1]
    return {
      label: reorder.handleLabel(label),
      position: announce(rowId),
      actions: [
        ...(above ? [{ label: reorder.moveLabels.up, target: above }] : []),
        ...(below ? [{ label: reorder.moveLabels.down, target: below }] : []),
      ],
    }
  }
  useLayoutEffect(() => {
    const list = root.current
    if (!list) return
    menuReorders.set(list, { describe, move })
    return () => { menuReorders.delete(list) }
  })
  useSidebarReorderSiteAgent(root, { reorder, labels, disabledIds, move })
  return (
    <DndContext
      accessibility={{
        announcements: {
          onDragStart: ({ active }) => announce(active.id),
          onDragOver: ({ active, over }) => over ? announce(active.id, over.id) : undefined,
          onDragEnd: ({ active, over }) => announce(active.id, over?.id),
          onDragCancel: ({ active }) => reorder.cancelled(labels.get(String(active.id)) ?? ''),
        },
        screenReaderInstructions: { draggable: reorder.instructions },
      }}
      collisionDetection={closestCenter}
      onDragEnd={({ active, over }) => {
        if (!over || active.id === over.id) return
        move(String(active.id), String(over.id))
      }}
      sensors={sensors}
    >
      <SortableContext items={reorder.ids} strategy={verticalListSortingStrategy}>{children}</SortableContext>
    </DndContext>
  )
}

const SidebarMenuSortableRow = ({
  children, reorder, row,
}: { children: (handle: ReactNode) => ReactNode; reorder: Reorder; row: SidebarMenuRow }) => {
  const { attributes, isDragging, listeners, setActivatorNodeRef, setNodeRef, transform, transition } =
    useSortable({ id: row.id, disabled: row.disabled })
  const label = reorder.handleLabel(row.label)
  return (
    <div
      className="sidebar-menu-sortable"
      data-dragging={isDragging || undefined}
      data-sidebar-reorder-id={row.id}
      data-sidebar-reorder-disabled={row.disabled ? 'true' : undefined}
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      {children(
        <button
          {...attributes} {...listeners}
          aria-label={label}
          className="sidebar-menu-control sidebar-menu-drag-handle"
          data-menu-part="drag-handle"
          ref={setActivatorNodeRef}
          title={label}
          type="button"
        ><Icon name="grip" size="sm" /></button>,
      )}
    </div>
  )
}

export type SidebarMenuReorderListProps = {
  items: SidebarMenuItem[]
  reorder: Reorder
  /** The list element the rows are drawn in; the page assistant reads its movable rows from it. */
  root: RefObject<HTMLDivElement | null>
  /** A row that stays where it is, and everything that is not a row. */
  renderItem: (item: SidebarMenuItem) => ReactNode
  /** A movable row, given the handle it is dragged by. */
  renderRow: (row: SidebarMenuRow, dragHandle: ReactNode) => ReactNode
}

/**
 * A list whose rows can be dragged into another order. It is the only part of
 * the sidebar that needs the drag library, so `SidebarMenuList` loads it when
 * a list is movable (docs/standards/admin/first-load.md) and draws the same
 * rows, not yet movable, until it arrives.
 */
export const SidebarMenuReorderList = ({
  items, reorder, root, renderItem, renderRow,
}: SidebarMenuReorderListProps) => {
  const rows = items.filter((item) => item.kind === 'row')
  return (
    <SidebarMenuReorder
      disabledIds={rows.filter((row) => row.disabled).map((row) => row.id)}
      labels={new Map(rows.map((row) => [row.id, row.label]))}
      reorder={reorder}
      root={root}
    >
      {items.map((item) => item.kind === 'row' && reorder.ids.includes(item.id) ? (
        <SidebarMenuSortableRow key={item.id} reorder={reorder} row={item}>
          {(dragHandle) => renderRow(item, dragHandle)}
        </SidebarMenuSortableRow>
      ) : renderItem(item))}
    </SidebarMenuReorder>
  )
}
