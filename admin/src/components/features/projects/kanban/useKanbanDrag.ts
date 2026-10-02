import { useEffect, useRef, useState } from 'react'
import {
  closestCorners, pointerWithin, type CollisionDetection, type DragEndEvent, type DragMoveEvent,
} from '@dnd-kit/core'
import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'
import type { BoardTaskRecord } from '../../../../facades/boards/hooks'
import { useGroupTask } from '../../../../facades/tasks/grouping-hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { parseGroupContainer } from './kanban-groups'
import { taskHierarchyRefusal } from './task-hierarchy-errors'

export type KanbanMove = (
  taskId: string, columnId: string, position: number,
) => Promise<unknown> | void
export type DropIntent = { kind: 'group'; id: string } | { kind: 'edge'; id: string; after: boolean }
const GROUP_DWELL_MS = 550

/** Stable targets during a drag: edges reorder; holding over a ticket's center groups. */
export const useKanbanDrag = ({ tasks, orderedTasks, containers, onMoveTask, onSettled }: {
  tasks: Map<string, BoardTaskRecord>
  orderedTasks: readonly BoardTaskRecord[]
  containers: Record<string, string[]>
  onMoveTask: KanbanMove
  onSettled: () => void
}) => {
  const { t } = useTranslation('projects')
  const group = useGroupTask()
  const [activeId, setActiveId] = useState<string | null>(null)
  const [intent, setIntent] = useState<DropIntent | null>(null)
  const [busy, setBusy] = useState(false)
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
    const hits = pointerWithin(args).filter((hit) => hit.id !== args.active.id)
    // Nested rows win over their group, and groups win over the column.
    return args.pointerCoordinates ? hits.sort((a, b) => {
      const area = (id: typeof a.id) => {
        const rect = args.droppableRects.get(id)
        return rect ? rect.width * rect.height : Infinity
      }
      return area(a.id) - area(b.id)
    }) : closestCorners(args)
  }
  const move = ({ active, over }: DragMoveEvent) => {
    if (!over || active.id === over.id) { clearPending(); select(null); return }
    const id = String(over.id)
    const target = tasks.get(id)
    const source = tasks.get(String(active.id))
    const point = pointer.current
    const center = point && point.y > over.rect.top + over.rect.height * .25
      && point.y < over.rect.bottom - over.rect.height * .25
    const canGroup = source?.type?.role !== 'epic' && !target?.parentTaskId
      && (target || id.startsWith('group:')) && target?.archivedAt == null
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
  const end = async ({ active, over }: DragEndEvent) => {
    const destination = currentIntent.current
    const id = String(active.id)
    const source = tasks.get(id)
    reset()
    if (!over || !source || !destination) return
    setBusy(true)
    setError(null)
    try {
      if (destination.kind === 'group') {
        const projected = parseGroupContainer(destination.id)
        if (projected && source.parentTaskId === projected.epicId && source.columnId !== projected.columnId) {
          const count = orderedTasks.filter((task) => task.columnId === projected.columnId).length
          await onMoveTask(id, projected.columnId, count)
        } else {
          await group.mutateAsync({ taskId: id, parentTaskId: projected?.epicId ?? destination.id })
        }
        setPulseId(projected?.epicId ?? destination.id)
      } else {
        const target = tasks.get(destination.id)
        const container = containers[destination.id] ? destination.id
          : Object.keys(containers).find((key) => containers[key]?.includes(destination.id))
        if (!container) return
        const siblings = (containers[container] ?? []).filter((sibling) => sibling !== id)
        const targetIndex = siblings.indexOf(destination.id)
        const index = targetIndex < 0 ? siblings.length : targetIndex + (destination.after ? 1 : 0)
        const beforeTaskId = siblings[index] ?? null
        const projected = parseGroupContainer(container)
        if (projected) {
          if (source.columnId !== projected.columnId) {
            const count = orderedTasks.filter((task) => task.columnId === projected.columnId).length
            await onMoveTask(id, projected.columnId, count)
          } else await group.mutateAsync({ taskId: id, parentTaskId: projected.epicId, beforeTaskId })
        } else {
          // Translate the visible slot into the full column's order, including filtered cards.
          const fullColumn = orderedTasks.filter((ticket) => ticket.columnId === container && ticket.id !== id)
          const beforeGroup = beforeTaskId ? parseGroupContainer(beforeTaskId) : null
          const position = beforeTaskId ? fullColumn.findIndex((ticket) => ticket.id === beforeTaskId
            || (beforeGroup && ticket.parentTaskId === beforeGroup.epicId)) : fullColumn.length
          await onMoveTask(id, target?.columnId ?? container, Math.max(position, 0))
        }
        setPulseId(id)
      }
    } catch (cause) {
      const code = cause instanceof ApiClientError ? cause.code : null
      setError(taskHierarchyRefusal(cause, t)?.message ?? (code === 'EPIC_TYPE_REQUIRED'
        ? t('ticketGrouping.epicTypeRequired') : formErrorMessage(cause, t('ticketGrouping.failed'))))
    } finally { setBusy(false) }
  }
  return {
    activeId, busy, error, intent, pulseId, setPulseId, collisionDetection,
    onDragStart: ({ active }: { active: { id: string | number } }) => {
      setError(null); setActiveId(String(active.id)); select(null)
    },
    onDragMove: move, onDragCancel: reset, onDragEnd: (event: DragEndEvent) => { void end(event) },
  }
}
