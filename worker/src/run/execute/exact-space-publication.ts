import { Prisma } from '@prisma/client'
import { visibleKnowledgeSpaceWhere } from '@nessie/db'
import { hashJsonValue } from '@deep/agent'
import type { ContextSourceReceipt } from './context-state-store.js'

const uuidParameters = (values: readonly string[]) => Prisma.join(values.map(value => Prisma.sql`${value}::uuid`))
type VersionRow = { id: string; version: number; body: string | null; contentHash: string | null; spaceId: string }

/** Serialize exact-space revocation and document movement with publication. */
export const authorizeExactSpacePublication = async (
  tx: Prisma.TransactionClient,
  receipt: ContextSourceReceipt,
  viewer: { organizationId: string; teamId: string | null; userId: string | null; organizationRole: string | null },
): Promise<void> => {
  const exactSpaceIds = new Set(receipt.basis.filter(scope => scope.scopeType === 'space').map(scope => scope.scopeId))
  if (!exactSpaceIds.size) return
  const { organizationId, teamId, userId, organizationRole } = viewer
  if (!teamId || !userId) throw new Error('An admitted document space is no longer readable')

  const sources = receipt.versions.filter(source => source.kind === 'knowledge_version')
  const versions = sources.length ? await tx.$queryRaw<VersionRow[]>(Prisma.sql`
    SELECT v.id, v.version_number AS version, v.body, v.source_content_hash AS "contentHash", p.space_id AS "spaceId"
    FROM knowledge_page_versions v JOIN knowledge_pages p ON p.id = v.page_id
    WHERE v.id IN (${uuidParameters(sources.map(source => source.id))}) AND p.organization_id = ${organizationId}::uuid
      AND p.deleted_at IS NULL
    ORDER BY v.id FOR SHARE OF v, p
  `) : []
  const current = new Map(versions.map(version => [version.id, version]))
  if (sources.some(source => {
    const row = current.get(source.id)
    return !row || String(row.version) !== source.version
      || (source.knowledgeSpaceId !== undefined && row.spaceId !== source.knowledgeSpaceId)
      || (row.contentHash ?? hashJsonValue(row.body)) !== source.hash
  })) throw new Error('An admitted document version changed before publication')

  // Mixed reads can include other authorized spaces. Check each actual placement
  // instead of requiring every version to belong to the exact private space.
  const scopeIds = [...new Set([...exactSpaceIds, ...versions.map(version => version.spaceId)])]
  await tx.$queryRaw(Prisma.sql`
    SELECT s.id FROM knowledge_spaces s JOIN projects p ON p.id = s.project_id
    WHERE s.id IN (${uuidParameters(scopeIds)}) AND s.organization_id = ${organizationId}::uuid
    ORDER BY s.id FOR SHARE OF s, p
  `)
  await tx.$queryRaw(Prisma.sql`
    SELECT id FROM knowledge_space_members WHERE space_id IN (${uuidParameters(scopeIds)}) AND user_id = ${userId}::uuid
    ORDER BY id FOR SHARE
  `)
  const readable = await tx.knowledgeSpace.findMany({
    where: {
      ...visibleKnowledgeSpaceWhere({ organizationId, teamId, userId, organizationRole }), id: { in: scopeIds },
    },
    select: { id: true, visibility: true, userId: true, ownerAgentId: true },
  })
  if (readable.length !== scopeIds.length || readable.some(space => exactSpaceIds.has(space.id)
    && (space.visibility !== 'private' || space.userId !== null || space.ownerAgentId !== null))) {
    throw new Error('An admitted document space is no longer readable')
  }
}
