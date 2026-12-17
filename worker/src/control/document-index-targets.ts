import type { Prisma } from '@prisma/client'

const filePage = (payload: { pageId: string; organizationId: string }): Prisma.KnowledgePageWhereInput => ({
  id: payload.pageId, organizationId: payload.organizationId, kind: 'file', deletedAt: null,
})

export const readIndexableFilePage = (db: Pick<Prisma.TransactionClient, 'knowledgePage'>,
  payload: { pageId: string; organizationId: string }) =>
  db.knowledgePage.findFirst({ where: filePage(payload),
    select: { id: true, organizationId: true, projectId: true, teamId: true, channelId: true,
      threadId: true, userId: true, visibility: true, sensitivityTier: true, privateToAgentId: true,
      taskId: true, publishedVersionId: true } })

/** Index the requested revision and any current or published rendition of the same bytes. */
export const lockFileIndexTargets = async (
  tx: Prisma.TransactionClient,
  payload: { organizationId: string; pageId: string; versionId: string; attachmentId: string },
) => {
  await tx.$queryRaw`SELECT id FROM knowledge_pages
    WHERE id = ${payload.pageId}::uuid AND organization_id = ${payload.organizationId}::uuid FOR NO KEY UPDATE`
  const page = await readIndexableFilePage(tx, payload)
  if (!page) return null
  const head = await tx.knowledgePageVersion.findFirst({
    where: { pageId: page.id, supersededDraft: false },
    orderBy: [{ versionNumber: 'desc' }, { draftRevision: 'desc' }],
    select: { id: true },
  })
  const versions = await tx.knowledgePageVersion.findMany({
    where: { pageId: page.id, attachmentId: payload.attachmentId, body: null,
      id: { in: [payload.versionId, head?.id, page.publishedVersionId].filter((id): id is string => Boolean(id)) } },
    orderBy: [{ versionNumber: 'asc' }, { draftRevision: 'asc' }],
    select: { id: true, draftRevision: true },
  })
  return { page, versions }
}
