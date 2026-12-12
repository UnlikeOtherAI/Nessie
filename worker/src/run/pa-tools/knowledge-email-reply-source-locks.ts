import { lockNativePage } from '@nessie/knowledge'
import { Prisma } from '@prisma/client'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

/** Hold document and instruction audiences until the existing provider dispatch transaction settles. */
export const lockReviewedDocumentSources = async (
  context: BuiltinToolRuntimeContext, versionIds: string[], projectId: string,
): Promise<void> => {
  const ids = Prisma.join([...new Set(versionIds)].sort().map(id => Prisma.sql`${id}::uuid`))
  // Native writers lock the page before reading or indexing its version: use the same order.
  const pages = await context.prisma.knowledgePageVersion.findMany({
    where: { id: { in: versionIds } }, select: { pageId: true },
  })
  for (const pageId of [...new Set(pages.map(row => row.pageId))].sort()) {
    await lockNativePage(context.prisma, context.channel.organizationId, pageId, 'share')
  }
  await context.prisma.$queryRaw(Prisma.sql`
    SELECT s.id FROM knowledge_spaces s JOIN knowledge_pages p ON p.space_id = s.id
    JOIN knowledge_page_versions v ON v.page_id = p.id
    WHERE v.id IN (${ids}) ORDER BY s.id FOR SHARE OF s
  `)
  await context.prisma.$queryRaw(Prisma.sql`
    SELECT v.id FROM knowledge_page_versions v WHERE v.id IN (${ids}) ORDER BY v.id FOR SHARE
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
