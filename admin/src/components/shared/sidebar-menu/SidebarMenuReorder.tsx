import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import {
  arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { ReactNode, RefObject } from 'react'

import { Icon } from '../../primitives/icons'
import type { SidebarMenuReorder as Reorder, SidebarMenuRow } from './model'
import { useSidebarReorderSiteAgent } from './useSidebarReorderSiteAgent'

export const SidebarMenuReorder = ({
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

export const SidebarMenuSortableRow = ({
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
