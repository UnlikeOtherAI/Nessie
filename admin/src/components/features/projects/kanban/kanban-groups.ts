import type { BoardCardDisplayRecord } from '@nessie/schemas'
import type { BoardListNode, BoardListTicket } from './board-list-tree'

export type KanbanGroupNode<T extends BoardListTicket = BoardCardDisplayRecord> =
  BoardListNode<T> & { instanceId: string; columnId: string }
export const groupContainerId = (columnId: string, epicId: string) => `group:${columnId}:${epicId}`
export const parseGroupContainer = (id: string) => {
  const [prefix, columnId, epicId] = id.split(':')
  return prefix === 'group' && columnId && epicId ? { columnId, epicId } : null
}

/** Resolve the same visible insertion slot for the preview and the saved move. */
export const kanbanDropSlot = (
  containers: Record<string, string[]>, activeId: string, destination: { id: string; after: boolean },
) => {
  const targetGroup = parseGroupContainer(destination.id)
  const containerId = targetGroup ? targetGroup.columnId : containers[destination.id] ? destination.id
    : Object.keys(containers).find((key) => containers[key]?.includes(destination.id))
  if (!containerId) return null
  const siblings = containers[containerId]?.filter((id) => id !== activeId)
  if (!siblings) return null
  const targetIndex = siblings.indexOf(destination.id)
  const index = targetIndex < 0 ? siblings.length : targetIndex + (destination.after ? 1 : 0)
  return { containerId, beforeId: siblings[index] ?? null }
}

/** An epic is one record, projected into each column holding its visible children. */
export const projectKanbanGroups = <T extends BoardListTicket>(
  nodes: BoardListNode<T>[], columnId: string | null, archiveId: string,
  orderedTasks: readonly T[] = [],
): KanbanGroupNode<T>[] => {
  const ranks = new Map(orderedTasks.filter((task) => task.columnId === columnId)
    .map((task, index) => [task.id, index]))
  const childAnchors = new Map<string, number>()
  for (const task of orderedTasks) {
    if (task.columnId !== columnId || !task.parentTaskId) continue
    const rank = ranks.get(task.id) ?? Infinity
    childAnchors.set(task.parentTaskId, Math.min(childAnchors.get(task.parentTaskId) ?? Infinity, rank))
  }
  const projected = nodes.flatMap((node) => {
    const children = node.children.filter((child) => child.row.kind === 'ticket' && child.row.task.columnId === columnId)
    const ownColumn = node.row.kind === 'ticket' ? node.row.task.columnId : node.row.epic.columnId
    const isEpic = node.row.kind === 'context' || node.row.task.type?.role === 'epic'
    const absent = isEpic ? children.length === 0 && (node.children.length > 0 || ownColumn !== columnId)
      : ownColumn !== columnId
    if (absent) return []
    const column = columnId ?? archiveId
    return [{ ...node, children, instanceId: isEpic ? groupContainerId(column, node.id) : node.id, columnId: column }]
  })
  const anchor = (node: KanbanGroupNode<T>) => childAnchors.get(node.id) ?? ranks.get(node.id) ?? Infinity
  return projected.sort((a, b) => anchor(a) - anchor(b))
}

export type EpicGroupCountSummary =
  | { kind: 'tickets'; count: number; showDropHint: boolean }
  | { kind: 'hiddenByFilter'; hidden: number; showDropHint: false }
  | { kind: 'matchingAndHidden'; visible: number; hidden: number; showDropHint: false }

/**
 * Describe an epic card's visible children alongside its board-wide progress.
 * When active board filters hide children, never contradict a non-zero
 * progress badge (`0/1`) with "0 tickets inside" or a drop-here prompt.
 */
export const epicGroupCountSummary = ({
  visibleCount,
  totalChildren,
  visibleAcrossBoard,
  filtered,
}: {
  visibleCount: number
  totalChildren: number
  visibleAcrossBoard: number
  filtered: boolean
}): EpicGroupCountSummary => {
  const hidden = Math.max(0, totalChildren - visibleAcrossBoard)
  if (filtered && hidden > 0) {
    return visibleCount === 0
      ? { kind: 'hiddenByFilter', hidden, showDropHint: false }
      : { kind: 'matchingAndHidden', visible: visibleCount, hidden, showDropHint: false }
  }
  if (visibleCount === 0 && totalChildren > 0) {
    return { kind: 'tickets', count: totalChildren, showDropHint: false }
  }
  return { kind: 'tickets', count: visibleCount, showDropHint: visibleCount === 0 }
}

/** Only real columns and their child tracks participate in dragging. */
export const kanbanDragContainers = <T extends BoardListTicket>(
  columns: readonly { id: string }[], byColumn: Record<string, KanbanGroupNode<T>[]>,
): Record<string, string[]> => {
  const map: Record<string, string[]> = {}
  for (const column of columns) {
    map[column.id] = (byColumn[column.id] ?? []).map((node) => node.instanceId)
    for (const node of byColumn[column.id] ?? []) {
      if (node.instanceId.startsWith('group:')) map[node.instanceId] = node.children.map((child) => child.id)
    }
  }
  return map
}
