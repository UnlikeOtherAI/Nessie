import type { Prisma } from '@prisma/client'
import type { ContainerDescription } from '@nessie/board-sources'
import { createTaskFieldDefinition, listTaskFieldDefinitions } from './task-fields.js'

/** Called after provider planning and authority consumption, with the project locked. */
export const createSourceFieldTargets = async (
  tx: Prisma.TransactionClient,
  project: { id: string; organizationId: string },
  description: ContainerDescription,
  targets: Record<string, string>,
  actorUserId: string,
): Promise<Record<string, string>> => {
  const resolved = { ...targets }
  const definitions = await listTaskFieldDefinitions(tx, project.id)
  for (const field of description.fields) {
    if (resolved[field.key] || field.key === 'labels') continue
    const match = definitions.find(definition => definition.name === field.label && definition.type === field.type)
    if (match) {
      resolved[field.key] = `field:${match.id}`
      continue
    }
    const created = await createTaskFieldDefinition(tx, project, {
      name: field.label, type: field.type,
      ...(field.options ? { options: field.options } : {}), createdByUserId: actorUserId,
    })
    // A differently typed existing field keeps its definition and stays unmapped.
    if ('id' in created) {
      definitions.push(created)
      resolved[field.key] = `field:${created.id}`
    }
  }
  return resolved
}
