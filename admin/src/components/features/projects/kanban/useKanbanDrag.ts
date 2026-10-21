import { useEffect, useRef, useState } from 'react'
import {
  closestCorners, pointerWithin, type CollisionDetection, type DragEndEvent, type DragMoveEvent,
} from '@dnd-kit/core'
import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'
import type { BoardCardDisplayRecord } from '@nessie/schemas'
import { useGroupTask, useReorderEpicColumn } from '../../../../facades/tasks/grouping-hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { kanbanDropSlot, parseGroupContainer } from './kanban-groups'
import { taskHierarchyRefusal } from './task-hierarchy-errors'

export type KanbanMove = (
  taskId: string, columnId: string, position: number,
) => Promise<unknown> | void
export type DropIntent = { kind: 'group'; id: string } | { kind: 'edge'; id: string; after: boolean }
const GROUP_DWELL_MS = 550

/** Stable targets during a drag: edges reorder; holding over a ticket's center groups. */
export const useKanbanDrag = ({ tasks, orderedTasks, containers, onMoveTask, onSettled, canDrop, disabled = false }: {
  tasks: Map<string, BoardCardDisplayRecord>
  orderedTasks: readonly BoardCardDisplayRecord[]
  containers: Record<string, string[]>
  onMoveTask: KanbanMove
  onSettled: () => void
  canDrop?: (taskId: string, targetId: string) => boolean
  disabled?: boolean
}) => {
  const { t } = useTranslation('projects')
  const group = useGroupTask()
  const reorderEpic = useReorderEpicColumn()
  const [activeId, setActiveId] = useState<string | null>(null)
  const [intent, setIntent] = useState<DropIntent | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [pulseId, setPulseId] = useState<string | null>(null)
  const pointer = useRef<{ x: number; y: number } | null>(null)
  const pending = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null)
  const currentIntent = useRef<DropIntent | null>(null)
  const select = (value: DropIntent | null) => { currentIntent.current = value; setIntent(value) }
  const clearPending = () => { if (pending.current) clearTimeout(pending.current.timer); pending.current = null }
  useEffect(() => () => { if (pending.current) clearTimeout(pending.current.timer) }, [])
  const collisionDetection: CollisionDetection = (args) => {
    pointer.current = args.pointerCoordinates
    const projection = parseGroupContainer(String(args.active.id))
    const scoped = { ...args, droppableContainers: args.droppableContainers.filter(container => projection
      ? container.id === projection.columnId || containers[projection.columnId]?.includes(String(container.id))
      : canDrop?.(String(args.active.id), String(container.id)) !== false) }
    // The gap above an epic is a root insertion slot. Its header and body
    // remain membership targets, including while a collapsed group opens.
    const point = args.pointerCoordinates
    const above = !projection && point ? scoped.droppableContainers.find((container) => {
      if (!parseGroupContainer(String(container.id))) return false
      const rect = args.droppableRects.get(container.id)
      return rect && point.x >= rect.left && point.x <= rect.right
        && point.y >= rect.top - 8 && point.y < rect.top
    }) : null
    if (above) return [{ id: above.id, data: { droppableContainer: above, value: 0 } }]
    const hits = pointerWithin(scoped).filter((hit) => {
      if (hit.id === args.active.id) return false
      const initial = args.active.rect.current.initial
      const point = args.pointerCoordinates
      return !(projection && hit.id === projection.columnId && initial && point
        && point.x >= initial.left && point.x <= initial.right && point.y >= initial.top && point.y <= initial.bottom)
    })
    // Nested rows win over their group, and groups win over the column.
    return args.pointerCoordinates ? hits.sort((a, b) => {
      const area = (id: typeof a.id) => {
        const rect = args.droppableRects.get(id)
        return rect ? rect.width * rect.height : Infinity
      }
      return area(a.id) - area(b.id)
    }) : closestCorners(scoped)
  }
  const move = ({ active, over }: DragMoveEvent) => {
    if (!over || active.id === over.id) { clearPending(); select(null); return }
    const id = String(over.id)
    const projection = parseGroupContainer(String(active.id))
    if (!projection && canDrop?.(String(active.id), id) === false) { clearPending(); select(null); return }
    if (projection) {
      clearPending()
      const within = id === projection.columnId || containers[projection.columnId]?.includes(id)
      const roots = containers[projection.columnId] ?? []
      const midpoint = over.rect.top + (parseGroupContainer(id) ? Math.min(over.rect.height, 60) : over.rect.height) / 2
      const after = pointer.current ? pointer.current.y > midpoint
        : roots.indexOf(String(active.id)) < roots.indexOf(id)
      select(within ? { kind: 'edge', id, after } : null)
      return
    }
    const target = tasks.get(id)
    const source = tasks.get(String(active.id))
    const point = pointer.current
    const projected = parseGroupContainer(id)
    if (projected && point && point.y < over.rect.top) {
      clearPending()
      select({ kind: 'edge', id, after: false })
      return
    }
    const center = point && point.y > over.rect.top + over.rect.height * .25
      && point.y < over.rect.bottom - over.rect.height * .25
    const canGroup = source?.type?.role !== 'epic' && !target?.parentTaskId
      && (target || id.startsWith('group:')) && target?.archivedAt == null
      && (!source?.externalLink || !target || source.boardId === target.boardId)
    if (canGroup && projected) {
      clearPending()
      select({ kind: 'group', id })
      return
    }
    if (canGroup && (center || id.startsWith('group:'))) {
      const parentId = id
      if (pending.current?.id !== parentId) {
        clearPending()
        select(null)
        pending.current = { id: parentId, timer: setTimeout(() => select({ kind: 'group', id: parentId }), GROUP_DWELL_MS) }
      }
      return
    }
    clearPending()
    select({ kind: 'edge', id, after: point ? point.y > over.rect.top + over.rect.height / 2 : false })
  }
  const reset = () => { clearPending(); select(null); setActiveId(null); onSettled() }
  const performDrop = async (id: string, destination: DropIntent) => {
    const source = tasks.get(id)
    const projection = parseGroupContainer(id)
    const refused = () => ({ status: 'failed' as const, error: 'kanban_move_unavailable' })
    if (disabled || busyRef.current || (!source && !projection)) return refused()
    // Re-check before grouping or moving: the task/workflow can refresh during a drag.
    if (!projection && canDrop?.(id, destination.id) === false) return refused()
    if (destination.kind === 'group' && source) {
      const parent = tasks.get(destination.id)
      if (source.type?.role === 'epic' || source.id === destination.id || parent?.parentTaskId
        || parent?.archivedAt || (source.externalLink && parent && source.boardId !== parent.boardId)) return refused()
    }
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      if (projection) {
        const siblings = (containers[projection.columnId] ?? []).filter((sibling) => sibling !== id)
        if (destination.id !== projection.columnId && !siblings.includes(destination.id)) return refused()
        const at = siblings.indexOf(destination.id)
        const before = siblings[at < 0 ? siblings.length : at + (destination.kind === 'edge' && destination.after ? 1 : 0)]
        await reorderEpic.mutateAsync({ taskId: projection.epicId, columnId: projection.columnId,
          beforeTaskId: before ? parseGroupContainer(before)?.epicId ?? before : null })
        setPulseId(projection.epicId)
      } else if (!source) return refused()
      else if (destination.kind === 'group') {
        const projected = parseGroupContainer(destination.id)
        await group.mutateAsync({ taskId: id, parentTaskId: projected?.epicId ?? destination.id })
        if (projected && source.columnId !== projected.columnId) {
          const count = orderedTasks.filter((task) => task.columnId === projected.columnId).length
          await onMoveTask(id, projected.columnId, count)
        }
        setPulseId(projected?.epicId ?? destination.id)
      } else {
        const target = tasks.get(destination.id)
        const slot = kanbanDropSlot(containers, id, destination)
        if (!slot) return refused()
        const { containerId: container, beforeId: beforeTaskId } = slot
        const projected = parseGroupContainer(container)
        if (projected) {
          await group.mutateAsync({ taskId: id, parentTaskId: projected.epicId, beforeTaskId })
          if (source.columnId !== projected.columnId) {
            const count = orderedTasks.filter((task) => task.columnId === projected.columnId).length
            await onMoveTask(id, projected.columnId, count)
          }
        } else {
          if (source.parentTaskId) await group.mutateAsync({ taskId: id, parentTaskId: null })
          // Translate the visible slot into the full column's order, including filtered cards.
          const fullColumn = orderedTasks.filter((ticket) => ticket.columnId === container && ticket.id !== id)
          const beforeGroup = beforeTaskId ? parseGroupContainer(beforeTaskId) : null
          const position = beforeTaskId ? fullColumn.findIndex((ticket) => ticket.id === beforeTaskId
            || (beforeGroup && (ticket.id === beforeGroup.epicId || ticket.parentTaskId === beforeGroup.epicId)))
            : fullColumn.length
          await onMoveTask(id, target?.columnId ?? container, Math.max(position, 0))
        }
        setPulseId(id)
      }
      return { status: 'dispatched' as const }
    } catch (cause) {
      const code = cause instanceof ApiClientError ? cause.code : null
      setError(taskHierarchyRefusal(cause, t)?.message ?? (code === 'EPIC_TYPE_REQUIRED'
        ? t('ticketGrouping.epicTypeRequired') : formErrorMessage(cause, t('ticketGrouping.failed'))))
      return { status: 'failed' as const, error: 'kanban_move_failed' }
    } finally { busyRef.current = false; setBusy(false) }
  }
  const end = async ({ active, over }: DragEndEvent) => {
    const destination = currentIntent.current
    reset()
    if (over && destination) await performDrop(String(active.id), destination)
  }
  return {
    activeId, busy, error, intent, pulseId, setPulseId, collisionDetection, performDrop,
    onDragStart: ({ active }: { active: { id: string | number } }) => {
      setError(null); setActiveId(String(active.id)); select(null)
    },
    onDragMove: move, onDragCancel: reset, onDragEnd: (event: DragEndEvent) => { void end(event) },
  }
}
