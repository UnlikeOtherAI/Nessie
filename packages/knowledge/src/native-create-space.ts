import { Prisma } from '@prisma/client'
import { lockKnowledgeSourcePolicyAgentIdsInTransaction } from '@nessie/db'
import { KnowledgeConflictError } from './errors.js'
import type { CreatePageInput } from './types.js'

/** Creation and exact-folder reuse acquire the same source-owner/space locks. */
export const admitCreationSpace = async (
  tx: Prisma.TransactionClient,
  input: Pick<CreatePageInput, 'organizationId' | 'spaceId' | 'privateToAgentId'>,
) => {
  const space = await tx.knowledgeSpace.findFirst({
    where: { id: input.spaceId, organizationId: input.organizationId, deletedAt: null },
  })
  if (!space) throw new KnowledgeConflictError('Knowledge space not found')
  const sourceOwnerId = input.privateToAgentId ?? space.privateToAgentId
  const sourceOwner = sourceOwnerId ? await tx.agent.findUnique({
    where: { id: sourceOwnerId }, select: { id: true, organizationId: true },
  }) : null
  if (sourceOwnerId && (!sourceOwner || sourceOwner.organizationId !== input.organizationId.toLowerCase())) {
    throw new KnowledgeConflictError('Knowledge source owner is unavailable in this organization')
  }
  await lockKnowledgeSourcePolicyAgentIdsInTransaction(tx, sourceOwner ? [sourceOwner.id] : [])
  if (sourceOwner) {
    const locked = await tx.$queryRaw<Array<{ id: string; organizationId: string }>>(Prisma.sql`
      SELECT id, organization_id::text AS "organizationId" FROM agents
      WHERE id = ${sourceOwner.id}::uuid FOR SHARE`)
    if (!locked[0] || locked[0].organizationId !== input.organizationId.toLowerCase()) {
      throw new KnowledgeConflictError('Knowledge source owner is unavailable in this organization')
    }
  }
  await tx.$queryRaw(Prisma.sql`SELECT id FROM knowledge_spaces WHERE id = ${space.id}::uuid FOR SHARE`)
  const currentSpace = await tx.knowledgeSpace.findFirst({
    where: { id: space.id, organizationId: input.organizationId, deletedAt: null },
  })
  if (!currentSpace || (input.privateToAgentId ?? currentSpace.privateToAgentId) !== sourceOwnerId) {
    throw new KnowledgeConflictError('Knowledge source ownership changed; retry the create')
  }
  return currentSpace
}
