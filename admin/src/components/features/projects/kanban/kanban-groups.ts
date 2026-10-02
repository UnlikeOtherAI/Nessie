import type { BoardTaskRecord } from '../../../../facades/boards/hooks'
import type { BoardListNode, BoardListTicket } from './board-list-tree'

export type KanbanGroupNode<T extends BoardListTicket = BoardTaskRecord> =
  BoardListNode<T> & { instanceId: string; columnId: string }
export const groupContainerId = (columnId: string, epicId: string) => `group:${columnId}:${epicId}`
export const parseGroupContainer = (id: string) => {
  const [prefix, columnId, epicId] = id.split(':')
  return prefix === 'group' && columnId && epicId ? { columnId, epicId } : null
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
