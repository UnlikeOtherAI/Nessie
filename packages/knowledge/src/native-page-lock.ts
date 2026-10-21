import { Prisma } from '@prisma/client'
import { lockKnowledgePageSourcePoliciesInTransaction,
  knowledgePageSourcePolicyAgentIdsInTransaction } from '@nessie/db'
import { KnowledgeConflictError } from './errors.js'

/** Serialize version creation and publication before either reads the current base/latest pointer. */
export const lockNativePage = async (
  tx: Prisma.TransactionClient, organizationId: string, pageId: string,
  mode: 'share' | 'update' = 'update',
): Promise<void> => {
  // Published-body grant writes share the source-policy -> page order used by
  // native version/publication writers. Read-only source pins keep their page
  // SHARE locks without acquiring policy locks after earlier page pins.
  const owners = mode === 'update'
    ? await lockKnowledgePageSourcePoliciesInTransaction(tx, organizationId, pageId) : null
  await tx.$queryRaw(Prisma.sql`
    SELECT id FROM knowledge_pages
    WHERE id = ${pageId}::uuid AND organization_id = ${organizationId}::uuid AND deleted_at IS NULL
    ${mode === 'share' ? Prisma.sql`FOR SHARE` : Prisma.sql`FOR NO KEY UPDATE`}
  `)
  if (owners && JSON.stringify(owners) !== JSON.stringify(
    await knowledgePageSourcePolicyAgentIdsInTransaction(tx, organizationId, pageId),
  )) throw new KnowledgeConflictError('Knowledge source ownership changed; retry the save')
}
