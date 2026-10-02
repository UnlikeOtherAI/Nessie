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
): KanbanGroupNode<T>[] => nodes.flatMap((node) => {
  const children = node.children.filter((child) => child.row.kind === 'ticket' && child.row.task.columnId === columnId)
  const ownColumn = node.row.kind === 'ticket' ? node.row.task.columnId : node.row.epic.columnId
  const isEpic = node.row.kind === 'context' || node.row.task.type?.role === 'epic'
  const absent = isEpic ? children.length === 0 && (node.children.length > 0 || ownColumn !== columnId)
    : ownColumn !== columnId
  if (absent) return []
  const column = columnId ?? archiveId
  return [{ ...node, children, instanceId: isEpic ? groupContainerId(column, node.id) : node.id, columnId: column }]
})
