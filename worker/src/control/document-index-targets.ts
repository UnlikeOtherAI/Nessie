import type { Prisma } from '@prisma/client'

const filePage = (payload: { pageId: string; organizationId: string }): Prisma.KnowledgePageWhereInput => ({
  id: payload.pageId, organizationId: payload.organizationId, kind: 'file', deletedAt: null,
})

export const readIndexableFilePage = (db: Pick<Prisma.TransactionClient, 'knowledgePage'>,
  payload: { pageId: string; organizationId: string }) =>
  db.knowledgePage.findFirst({ where: filePage(payload),
    select: { id: true, organizationId: true, projectId: true, teamId: true, channelId: true,
      threadId: true, userId: true, visibility: true, sensitivityTier: true, privateToAgentId: true, taskId: true } })

/** A rename may have retained the requested revision while extraction was reading the same file. */
export const lockFileIndexTargets = async (
  tx: Prisma.TransactionClient,
  payload: { organizationId: string; pageId: string; versionId: string; attachmentId: string },
) => {
  await tx.$queryRaw`SELECT id FROM knowledge_pages
    WHERE id = ${payload.pageId}::uuid AND organization_id = ${payload.organizationId}::uuid FOR NO KEY UPDATE`
  const page = await readIndexableFilePage(tx, payload)
  if (!page) return null
  const original = await tx.knowledgePageVersion.findFirst({ where: {
    id: payload.versionId, pageId: page.id, attachmentId: payload.attachmentId,
  }, select: { id: true, draftRevision: true, supersededDraft: true } })
  if (!original) return null
  const versions = [original]
  if (original.supersededDraft) {
    const head = await tx.knowledgePageVersion.findFirst({
      where: { pageId: page.id, supersededDraft: false },
      orderBy: [{ versionNumber: 'desc' }, { draftRevision: 'desc' }],
      select: { id: true, draftRevision: true, supersededDraft: true, body: true, attachmentId: true },
    })
    if (head?.attachmentId === payload.attachmentId && head.body === null) versions.push(head)
  }
  return { page, versions }
}
