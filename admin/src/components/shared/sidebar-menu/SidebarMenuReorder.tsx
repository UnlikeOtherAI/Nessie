import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import {
  arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { ReactNode } from 'react'

import { Icon } from '../../primitives/icons'
import type { SidebarMenuReorder as Reorder, SidebarMenuRow } from './model'

export const SidebarMenuReorder = ({
  children, labels, reorder,
}: { children: ReactNode; labels: Map<string, string>; reorder: Reorder }) => {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const announce = (id: string | number, overId: string | number = id) =>
    reorder.announcement(labels.get(String(id)) ?? '', reorder.ids.indexOf(String(overId)) + 1, reorder.ids.length)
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
        const from = reorder.ids.indexOf(String(active.id))
        const to = reorder.ids.indexOf(String(over.id))
        if (from >= 0 && to >= 0) reorder.onReorder(arrayMove(reorder.ids, from, to))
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
    useSortable({ id: row.id })
  const label = reorder.handleLabel(row.label)
  return (
    <div
      className="sidebar-menu-sortable"
      data-dragging={isDragging || undefined}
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
