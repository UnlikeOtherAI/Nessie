import { Prisma } from '@prisma/client'
import { knowledgeSpaceInTeamWhere, visibleKnowledgeSpaceWhere } from '@nessie/db'
import { knowledgeVersionBodyHolds } from '@nessie/knowledge'
import type { ContextSourceReceipt } from './context-state-store.js'

const uuidParameters = (values: readonly string[]) => Prisma.join(values.map(value => Prisma.sql`${value}::uuid`))
type VersionRow = { id: string; version: number; body: string | null; sourceContentHash: string | null
  draftRevision: number | null; spaceId: string }

/** Serialize exact-space revocation and document movement with publication. */
export const authorizeExactSpacePublication = async (
  tx: Prisma.TransactionClient,
  receipt: ContextSourceReceipt,
  viewer: { organizationId: string; teamId: string | null; userId: string | null; organizationRole: string | null },
): Promise<void> => {
  const exactSpaceIds = new Set(receipt.basis.filter(scope => scope.scopeType === 'space').map(scope => scope.scopeId))
  const directShareIds = receipt.basis.filter(scope => scope.scopeType === 'knowledge_page_share')
    .map(scope => scope.scopeId)
  if (!exactSpaceIds.size && !directShareIds.length) return
  const { organizationId, teamId, userId, organizationRole } = viewer
  if (!teamId || !userId) throw new Error('An admitted document space is no longer readable')

  const sources = receipt.versions.filter(source => source.kind === 'knowledge_version')
  const versions = sources.length ? await tx.$queryRaw<VersionRow[]>(Prisma.sql`
    SELECT v.id, v.version_number AS version, v.body, v.source_content_hash AS "sourceContentHash",
      v.draft_revision AS "draftRevision", p.space_id AS "spaceId"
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
      || !knowledgeVersionBodyHolds(row, source)
  })) throw new Error('An admitted document version changed before publication')

  // Mixed reads can include other authorized spaces. Check each actual placement
  // instead of requiring every version to belong to the exact private space.
  const sharedSources = sources.filter(source => source.knowledgePageShare)
  if (directShareIds.length) {
    if (!sharedSources.length) throw new Error('An admitted document share has no version receipt')
    const grants = await tx.$queryRaw<{ id: string; versionId: string }[]>(Prisma.sql`
      SELECT g.id, v.id AS "versionId" FROM knowledge_page_shares g
      JOIN knowledge_pages p ON p.id = g.page_id AND p.space_id = g.space_id AND p.kind = 'document'
      JOIN knowledge_page_versions v ON v.page_id = p.id
      JOIN knowledge_spaces s ON s.id = p.space_id AND s.user_id = g.granted_by_user_id
      JOIN projects project ON project.id = s.project_id AND project.id = p.project_id
      WHERE g.id IN (${uuidParameters(directShareIds)}) AND g.grantee_user_id = ${userId}::uuid
        AND g.organization_id = ${organizationId}::uuid AND p.organization_id = g.organization_id
        AND s.organization_id = g.organization_id AND s.visibility = 'private' AND s.owner_agent_id IS NULL
        AND s.deleted_at IS NULL AND p.status <> 'archived' AND p.deleted_at IS NULL
        AND v.id IN (${uuidParameters(sources.map(source => source.id))})
      ORDER BY g.id, v.id FOR SHARE OF g, p, s, project, v
    `)
    if (directShareIds.some(id => !sharedSources.some(source => source.knowledgePageShare?.id === id))
      || sharedSources.some(source => source.knowledgePageShare?.teamId !== teamId
        || !grants.some(grant => grant.id === source.knowledgePageShare?.id && grant.versionId === source.id))) {
      throw new Error('An admitted document share was revoked before publication')
    }
    const homes = [...new Set(sharedSources.map(source => current.get(source.id)!.spaceId))]
    const inTeam = await tx.knowledgeSpace.count({ where: { id: { in: homes },
      ...knowledgeSpaceInTeamWhere(teamId, null) } })
    if (inTeam !== homes.length) {
      throw new Error('An admitted document share left its selected team')
    }
  }
  if (!exactSpaceIds.size) return
  const ordinaryHomes = sources.filter(source => !source.knowledgePageShare)
    .map(source => current.get(source.id)!.spaceId)
  const scopeIds = [...new Set([...exactSpaceIds, ...ordinaryHomes])]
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
