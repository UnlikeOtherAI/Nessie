import { knowledgePageSourcePolicyAgentIdsInTransaction, lockKnowledgePageSourcePoliciesInTransaction } from '@nessie/db'
import { Prisma } from '@prisma/client'
import { KnowledgeConflictError } from './errors.js'

const ARCHIVED_PAGE_MESSAGE = 'Archived pages are read-only'

export const getMutablePage = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  pageId: string,
  prelockedSourceAgentIds?: readonly string[],
) => {
  const lockedAgentIds = prelockedSourceAgentIds
    ? await knowledgePageSourcePolicyAgentIdsInTransaction(tx, organizationId, pageId)
    : await lockKnowledgePageSourcePoliciesInTransaction(tx, organizationId, pageId)
  if (prelockedSourceAgentIds && lockedAgentIds.some((id) => !prelockedSourceAgentIds.includes(id))) {
    throw new KnowledgeConflictError('Knowledge source ownership changed; retry the save')
  }
  // All version writers and publication share this row lock. The expected
  // version check and publication cannot race a save of a newer draft.
  await tx.$queryRaw(Prisma.sql`SELECT id FROM knowledge_pages
    WHERE id = ${pageId}::uuid AND organization_id = ${organizationId}::uuid FOR NO KEY UPDATE`)
  const currentAgentIds = await knowledgePageSourcePolicyAgentIdsInTransaction(tx, organizationId, pageId)
  if (JSON.stringify(currentAgentIds) !== JSON.stringify(lockedAgentIds)) {
    throw new KnowledgeConflictError('Knowledge source ownership changed; retry the save')
  }
  const page = await tx.knowledgePage.findFirst({
    where: { id: pageId, organizationId, deletedAt: null },
    select: {
      id: true,
      spaceId: true,
      status: true,
      organizationId: true,
      projectId: true,
      teamId: true,
      channelId: true,
      threadId: true,
      userId: true,
      visibility: true,
      sensitivityTier: true,
      privateToAgentId: true,
      publishedVersionId: true,
      openVersionId: true,
      revision: true,
      summary: true,
      metadataDisclosure: true,
      kind: true,
      taskId: true,
      title: true,
      parentPageId: true,
      documentRole: true,
      coreDocumentFor: { select: { role: true } },
    },
  })
  if (!page) return null
  if (page.status === 'archived') throw new KnowledgeConflictError(ARCHIVED_PAGE_MESSAGE)
  return page
}
