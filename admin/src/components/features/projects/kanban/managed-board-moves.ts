import { managedColumnTargetState } from '@nessie/schemas'
import type { BoardColumnView } from './kanban-config'
import { parseGroupContainer } from './kanban-groups'

export const canMoveToBoardColumn = (
  task: { externalLink?: Parameters<typeof managedColumnTargetState>[0] },
  column: BoardColumnView, managedSourceId?: string | null,
): boolean => !managedSourceId || managedColumnTargetState(task.externalLink,
  { ...column, stateBindings: column.stateBindings ?? [] }, managedSourceId) !== null

/** Both collision detection and final drop admission resolve nested targets through their owning column. */
export const kanbanTargetColumn = (
  id: string, containers: Record<string, string[]>,
): string | null => {
  const projected = parseGroupContainer(id)
  if (projected) return projected.columnId
  if (containers[id]) return id
  const container = Object.keys(containers).find(key => containers[key]?.includes(id))
  return container ? parseGroupContainer(container)?.columnId ?? container : null
}
