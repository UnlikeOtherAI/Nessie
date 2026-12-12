import { Prisma } from '@prisma/client'
import type { ContainerDescription } from '@nessie/board-sources'
import {
  BoardColumnStateBindingsSchema,
  type BoardSourceStateMapping,
  type LinearBoardConfig,
} from '@nessie/schemas'

/** A workflow state has its own identity even when names or lifecycle categories coincide. */
export const linearManagedStateMapping = (
  description: ContainerDescription, previous: BoardSourceStateMapping[],
): BoardSourceStateMapping[] => {
  const current = new Set(description.states.map((state) => state.id))
  if (current.size !== description.states.length) throw new Error('LINEAR_WORKFLOW_INVALID')
  const defaults = new Set<string>()
  const active = description.states.map((state): BoardSourceStateMapping => {
    const category = state.suggestedCategory
    if (category === null) throw new Error('LINEAR_WORKFLOW_INVALID')
    const isDefaultForCategory = category !== 'archived' && !defaults.has(category)
    defaults.add(category)
    return { externalStateId: state.id, externalStateName: state.name, category, isDefaultForCategory, retired: false }
  })
  return [...active, ...previous.filter((state) => !current.has(state.externalStateId))
    .map((state) => ({ ...state, isDefaultForCategory: false, retired: true }))]
}

/**
 * Run only inside the source/configuration transaction after destination authority is checked.
 * Existing state bindings retain column IDs; disappeared states retain history and reject new moves.
 */
export const reconcileLinearBoardColumns = async (
  tx: Prisma.TransactionClient,
  source: { id: string; organizationId: string; stateMapping: BoardSourceStateMapping[] },
  config: LinearBoardConfig,
  description: ContainerDescription,
): Promise<BoardSourceStateMapping[]> => {
  const mapping = linearManagedStateMapping(description, source.stateMapping)
  const destinations = [
    config.aggregateBoardId, config.fallback.boardId, ...config.projectRoutes.map((row) => row.boardId),
  ]
  for (const boardId of [...new Set(destinations)].sort()) {
    const board = await tx.board.findFirst({ where: {
      id: boardId, organizationId: source.organizationId, managedSourceId: source.id,
    }, select: { id: true } })
    if (!board) throw new Error('LINEAR_DESTINATION_CHANGED')
    const columns = await tx.boardColumn.findMany({ where: { boardId }, orderBy: [{ position: 'asc' }, { id: 'asc' }] })
    const byState = new Map<string, (typeof columns)[number]>()
    for (const column of columns) {
      const bindings = BoardColumnStateBindingsSchema.parse(column.stateBindings)
      for (const binding of bindings) {
        if (binding.sourceId !== source.id || byState.has(binding.externalStateId)) {
          throw new Error('LINEAR_COLUMN_BINDING_INVALID')
        }
        byState.set(binding.externalStateId, column)
      }
    }
    const retained = new Set<string>()
    for (const [position, state] of mapping.entries()) {
      // Archived is a lifecycle, not a fifth active status category. Its exact column remains visible.
      const category = state.category === 'archived' ? 'done' : state.category
      if (category === null) throw new Error('LINEAR_WORKFLOW_INVALID')
      const bound = byState.get(state.externalStateId)
      const existing = bound && !retained.has(bound.id) ? bound : undefined
      const data = { name: state.externalStateName, systemNameKey: null, category, position,
        sourceStateRetired: state.retired === true,
        stateBindings: [{ sourceId: source.id, externalStateId: state.externalStateId }] }
      const column = existing
        ? await tx.boardColumn.update({ where: { id: existing.id }, data })
        : await tx.boardColumn.create({ data: { ...data, boardId, organizationId: source.organizationId } })
      retained.add(column.id)
    }
    // Former generic columns are never deleted; existing local pins/history keep their references.
    for (const [index, column] of columns.filter((row) => !retained.has(row.id)).entries()) {
      await tx.boardColumn.update({ where: { id: column.id },
        data: { sourceStateRetired: true, position: mapping.length + index } })
    }
  }
  await tx.boardSource.update({ where: { id: source.id }, data: { stateMapping: mapping } })
  return mapping
}
