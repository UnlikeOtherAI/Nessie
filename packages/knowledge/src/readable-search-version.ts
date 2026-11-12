import { Prisma } from '@prisma/client'
import type { DisclosureViewer } from '@nessie/runtime'
import { readablePageMetadataSql } from './page-metadata-disclosure.js'

/** The SQL counterpart of the version reader, with `v` bound by the caller. */
const versionReadable = (viewer?: DisclosureViewer): Prisma.Sql => {
  if (!viewer) return Prisma.sql`TRUE`
  if (viewer.kind === 'denied') return Prisma.sql`FALSE`
  const scopes = viewer.kind === 'autonomous' ? [] : viewer.scopes
  const reachable = scopes.map(scope =>
    Prisma.sql`(b.scope_type = ${scope.scopeType} AND b.scope_id = ${scope.scopeId}::uuid)`)
  const channels = scopes.filter(scope => scope.scopeType === 'channel').map(scope => scope.scopeId)
  return Prisma.sql`
    NOT EXISTS (
      SELECT 1 FROM knowledge_page_version_basis_scopes b WHERE b.version_id = v.id
      ${reachable.length ? Prisma.sql`AND NOT (${Prisma.join(reachable, ' OR ')})` : Prisma.empty}
    ) AND NOT EXISTS (
      SELECT 1 FROM knowledge_page_version_disclosure_sources ds WHERE ds.version_id = v.id
      ${channels.length ? Prisma.sql`AND ds.source_channel_id NOT IN (
        ${Prisma.join(channels.map(id => Prisma.sql`${id}::uuid`))}
      )` : Prisma.empty}
    )`
}

/** Full metadata remains gated by every version; otherwise search only published bytes. */
export const readableSearchVersionJoin = (
  viewer?: DisclosureViewer, publishedOnly = false, releasedVersionIds: string[] = [],
): Prisma.Sql => {
  const readable = versionReadable(viewer)
  const publishedReadable = releasedVersionIds.length
    ? Prisma.sql`((${readable}) OR v.id IN (${Prisma.join(releasedVersionIds.map(id => Prisma.sql`${id}::uuid`))}))`
    : readable
  const fullAccess = viewer?.kind === 'denied' || publishedOnly ? Prisma.sql`FALSE` : Prisma.sql`NOT EXISTS (
    SELECT 1 FROM knowledge_page_versions v WHERE v.page_id = p.id AND NOT (${readable})
  )`
  return Prisma.sql`
    JOIN LATERAL (
      SELECT ((${fullAccess}) AND ${readablePageMetadataSql(viewer)}) AS full_access
    ) access ON TRUE
    LEFT JOIN LATERAL (
      SELECT v.id, v.body, v.created_at FROM knowledge_page_versions v
      WHERE v.page_id = p.id AND ${readablePageMetadataSql(viewer)} AND (${publishedReadable})
        AND (access.full_access OR (p.kind IN ('document'::"KnowledgePageKind"
          ${publishedOnly ? Prisma.sql`, 'file'::"KnowledgePageKind"` : Prisma.empty}) AND v.id = p.published_version_id))
      ORDER BY v.version_number DESC LIMIT 1
    ) visible_version ON TRUE
  `
}
