import { Prisma, type PrismaClient } from '@prisma/client'
import { viewerSatisfiesBasis, type BasisScopeRow, type DisclosureViewer } from '@nessie/runtime'

/** Every retained version must be readable, so each distinct scope needs checking once per page. */
export const nativePageIdsWithUnreadableVersions = async (
  prisma: PrismaClient,
  organizationId: string,
  pageIds: readonly string[],
  viewer: DisclosureViewer,
  includeDeleted = false,
): Promise<ReadonlySet<string>> => {
  if (viewer.kind === 'denied') return new Set(pageIds)
  const restricted = new Set<string>()
  if (pageIds.length === 0) return restricted

  const scopes = await prisma.$queryRaw<Array<BasisScopeRow & { pageId: string }>>(Prisma.sql`
    WITH retained AS (
      SELECT v.id, p.id AS page_id
      FROM knowledge_pages p
      JOIN knowledge_page_versions v ON v.page_id = p.id
      WHERE p.organization_id = ${organizationId}::uuid
        AND p.id = ANY(${pageIds}::uuid[])
        ${includeDeleted ? Prisma.empty : Prisma.sql`AND p.deleted_at IS NULL`}
    )
    SELECT r.page_id AS "pageId", b.scope_type AS "scopeType", b.scope_id AS "scopeId"
    FROM retained r
    JOIN knowledge_page_version_basis_scopes b ON b.version_id = r.id
    UNION
    SELECT r.page_id, 'channel', s.source_channel_id
    FROM retained r
    JOIN knowledge_page_version_disclosure_sources s ON s.version_id = r.id
  `)
  const byPage = new Map<string, BasisScopeRow[]>()
  for (const scope of scopes) {
    const existing = byPage.get(scope.pageId)
    if (existing) existing.push(scope)
    else byPage.set(scope.pageId, [scope])
  }
  for (const [pageId, basis] of byPage) {
    if (!viewerSatisfiesBasis(basis, viewer)) restricted.add(pageId)
  }
  return restricted
}
