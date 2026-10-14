import { Prisma } from '@prisma/client'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

/** Hold document and instruction audiences until the existing provider dispatch transaction settles. */
export const lockReviewedDocumentSources = async (
  context: BuiltinToolRuntimeContext, versionIds: string[], projectId: string,
): Promise<void> => {
  const ids = Prisma.join([...new Set(versionIds)].sort().map(id => Prisma.sql`${id}::uuid`))
  // Publish, privacy, transfer and deletion writers update these same rows.
  await context.prisma.$queryRaw(Prisma.sql`
    SELECT v.id FROM knowledge_page_versions v
    JOIN knowledge_pages p ON p.id = v.page_id JOIN knowledge_spaces s ON s.id = p.space_id
    WHERE v.id IN (${ids}) ORDER BY s.id, p.id, v.id FOR SHARE OF s, p, v
  `)
  await context.prisma.$queryRaw`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR SHARE`
  const basis = await context.prisma.knowledgePageVersionBasisScope.findMany({ where: {
    versionId: { in: versionIds }, scopeType: 'agent',
  }, select: { scopeId: true } })
  if (!basis.length) return
  const agents = Prisma.join([...new Set(basis.map(row => row.scopeId))].sort().map(id => Prisma.sql`${id}::uuid`))
  await context.prisma.$queryRaw(Prisma.sql`
    SELECT id FROM agents WHERE id IN (${agents}) ORDER BY id FOR SHARE
  `)
  // Removing the qualifying binding or making its channel private cannot race the last source check.
  await context.prisma.$queryRaw(Prisma.sql`
    SELECT b.id FROM agent_bindings b JOIN channels c ON c.id = b.channel_id
    WHERE b.agent_id IN (${agents}) ORDER BY c.id, b.id FOR SHARE OF c, b
  `)
}
