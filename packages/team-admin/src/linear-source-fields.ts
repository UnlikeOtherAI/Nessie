import { Prisma, type TaskFieldDefinition } from '@prisma/client'
import type { BoardSourceFieldMapping } from '@nessie/schemas'
import { sourceEventAuthorship } from './board-source-apply-events.js'
import { isUuid } from './task-access.js'

type Db = Prisma.TransactionClient

/** Product-specific definitions follow an explicit canonical route; human identities never get copied. */
const destinationField = async (
  tx: Db,
  original: TaskFieldDefinition,
  projectId: string,
) => {
  const existing = await tx.taskFieldDefinition.findUnique({
    where: { projectId_name: { projectId, name: original.name } },
  })
  if (existing) {
    if (existing.type !== original.type || JSON.stringify(existing.options) !== JSON.stringify(original.options)) {
      throw new Error('LINEAR_FIELD_TARGET_CONFLICT')
    }
    return existing
  }
  const position = await tx.taskFieldDefinition.count({ where: { projectId } })
  return tx.taskFieldDefinition.create({ data: {
    projectId, organizationId: original.organizationId, name: original.name, type: original.type, position,
    options: original.options as Prisma.InputJsonValue, config: original.config as Prisma.InputJsonValue,
    showOnCard: original.showOnCard,
  } })
}

/** Resolve each source-owned external field against the destination's own definition IDs. */
export const linearSourceFieldMappings = async (
  tx: Db,
  input: { organizationId: string; sourceProjectId: string; projectId: string; mappings: BoardSourceFieldMapping[] },
): Promise<BoardSourceFieldMapping[]> => {
  if (input.sourceProjectId === input.projectId) return input.mappings
  const mappings: BoardSourceFieldMapping[] = []
  for (const mapping of input.mappings) {
    if (!mapping.target.startsWith('field:')) { mappings.push(mapping); continue }
    const original = await tx.taskFieldDefinition.findFirst({ where: {
      id: mapping.target.slice('field:'.length), organizationId: input.organizationId, projectId: input.sourceProjectId,
    } })
    if (!original) throw new Error('LINEAR_FIELD_TARGET_INVALID')
    const target = await destinationField(tx, original, input.projectId)
    mappings.push({ ...mapping, target: `field:${target.id}` })
  }
  return mappings
}

/** Preserve stored values by resolving equivalent product definitions during an authorized ownership move. */
export const rehomeLinearTaskFields = async (
  tx: Db,
  input: { taskId: string; sourceId: string; organizationId: string; fromProjectId: string; projectId: string },
): Promise<void> => {
  if (input.fromProjectId === input.projectId) return
  const task = await tx.task.findUniqueOrThrow({ where: { id: input.taskId }, select: { fieldValues: true } })
  const values = task.fieldValues && typeof task.fieldValues === 'object' && !Array.isArray(task.fieldValues)
    ? task.fieldValues : {}
  const definitions = await tx.taskFieldDefinition.findMany({ where: {
    organizationId: input.organizationId, projectId: input.fromProjectId,
    id: { in: Object.keys(values).filter(isUuid) },
  } })
  const settled: Record<string, Prisma.InputJsonValue | null> = {}
  for (const definition of definitions) {
    const target = await destinationField(tx, definition, input.projectId)
    settled[target.id] = values[definition.id] as Prisma.InputJsonValue | null
  }
  await tx.taskEvent.create({ data: { taskId: input.taskId, eventType: 'fields_rehomed', payload: {
    ...sourceEventAuthorship(input.sourceId), fromProjectId: input.fromProjectId, toProjectId: input.projectId,
    previousValues: values as Prisma.InputJsonValue, nextValues: settled,
  } } })
  // Preserve the exact old values in ticket history; active values use the new scope.
  await tx.task.update({ where: { id: input.taskId }, data: { fieldValues: settled } })
}
