import type { GridColumn } from './column-types'

// Dragging a header to reorder: the whole new order of the live columns, which is what the API takes.

/** Move `draggedId` to where `targetId` stands, among every live column. */
export const reorderedIds = (columns: readonly GridColumn[], targetId: string, draggedId: string): string[] => {
  const ids = columns.map((column) => column.id).filter((id) => id !== draggedId)
  const from = columns.findIndex((column) => column.id === draggedId)
  const to = columns.findIndex((column) => column.id === targetId)
  const at = ids.indexOf(targetId)
  ids.splice(from < to ? at + 1 : at, 0, draggedId)
  return ids
}
