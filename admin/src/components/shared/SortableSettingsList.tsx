import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import {
  arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Icon } from '../primitives/icons'

/** One order interaction for settings lists, held until the confirmed read returns. */
export const SortableSettingsList = <T extends { id: string }>({
  children, disabled = false, items, label, onMove, onMoveError,
}: {
  children: (ordered: T[], busy: boolean) => ReactNode
  disabled?: boolean
  items: readonly T[]
  label: (item: T) => string
  onMove: (id: string, position: number) => Promise<unknown>
  onMoveError: (cause: unknown) => void
}) => {
  const { t } = useTranslation('common')
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null)
  const ordered = pendingOrder
    ? [...items].sort((a, b) => pendingOrder.indexOf(a.id) - pendingOrder.indexOf(b.id)) : [...items]
  const ids = ordered.map(item => item.id)
  const labels = new Map(items.map(item => [item.id, label(item)]))
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const announce = (id: string | number, overId: string | number = id) => t('reorder.position', {
    name: labels.get(String(id)), position: ids.indexOf(String(overId)) + 1, count: ids.length,
  })
  const move = async (id: string, overId: string) => {
    const from = ids.indexOf(id), to = ids.indexOf(overId)
    if (disabled || pendingOrder || from < 0 || to < 0 || from === to) return
    setPendingOrder(arrayMove(ids, from, to))
    try {
      await onMove(id, to)
    } catch (cause) {
      onMoveError(cause)
    } finally {
      setPendingOrder(null)
    }
  }
  return <DndContext
    accessibility={{
      screenReaderInstructions: { draggable: t('reorder.instructions') },
      announcements: {
        onDragStart: ({ active }) => announce(active.id),
        onDragOver: ({ active, over }) => over ? announce(active.id, over.id) : undefined,
        onDragEnd: ({ active, over }) => announce(active.id, over?.id),
        onDragCancel: () => t('reorder.cancelled'),
      },
    }}
    collisionDetection={closestCenter}
    onDragEnd={({ active, over }) => { if (over) void move(String(active.id), String(over.id)) }}
    sensors={sensors}
  >
    <SortableContext items={ids} strategy={verticalListSortingStrategy}>
      {children(ordered, disabled || pendingOrder !== null)}
    </SortableContext>
  </DndContext>
}

/** The same 44 px three-bar handle for columns and ticket types. */
export const SortableSettingsItem = ({
  as: Element = 'div', children, className, disabled, id, label,
}: {
  as?: 'div' | 'li'
  children: (handle: ReactNode) => ReactNode
  className?: string
  disabled: boolean
  id: string
  label: string
}) => {
  const { t } = useTranslation('common')
  const { attributes, isDragging, listeners, setActivatorNodeRef, setNodeRef, transform, transition } =
    useSortable({ id, disabled })
  return <Element
    className={className}
    data-sortable-id={id}
    ref={setNodeRef}
    style={{ position: 'relative', transform: CSS.Transform.toString(transform), transition,
      zIndex: isDragging ? 1 : undefined }}
  >
    {children(<button
      {...attributes} {...listeners}
      aria-label={t('reorder.handle', { name: label })}
      className="inline-flex h-11 w-11 shrink-0 touch-none items-center justify-center rounded
        cursor-grab text-[color:var(--tx3)] hover:bg-[color:var(--main-hover)]
        active:cursor-grabbing disabled:cursor-default disabled:opacity-30"
      disabled={disabled}
      ref={setActivatorNodeRef}
      title={t('reorder.handle', { name: label })}
      type="button"
    ><Icon name="reorder" size="lg" /></button>)}
  </Element>
}
