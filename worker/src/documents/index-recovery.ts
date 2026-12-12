import type { PrismaClient } from '@prisma/client'
import { DOCUMENT_INDEX_TOPIC, KnowledgeExtractJobPayloadSchema, type DocumentExtractJobPayload } from '@nessie/schemas'
import { enqueueQueueJob } from '../queue.js'

/** A successfully retried preview also recovers an abandoned indexing dependency through normal queue admission. */
export const recoverPreparedDocumentIndexes = async (
  prisma: PrismaClient, payload: DocumentExtractJobPayload, attachmentId: string,
): Promise<void> => {
  if (!payload.source.allowExternalProcessing) return
  let cursor: string | undefined
  while (true) {
    const versions = await prisma.knowledgePageVersion.findMany({ where: { attachmentId,
      page: { organizationId: payload.organizationId, kind: 'file', deletedAt: null } },
      orderBy: { id: 'asc' }, take: 100, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, pageId: true } })
    if (!versions.length) return
    for (const version of versions) {
      const [chunks, original] = await Promise.all([
        prisma.knowledgePageChunk.count({ where: { versionId: version.id } }),
        prisma.queueJob.findFirst({ where: { idempotencyKey: `kb-extract:${version.pageId}:${version.id}` },
          select: { payload: true, status: true } }),
      ])
      if (chunks || original?.status === 'pending' || original?.status === 'processing') continue
      const parsed = KnowledgeExtractJobPayloadSchema.safeParse(original?.payload)
      const task = parsed.success ? parsed.data : payload.source.kind === 'knowledge'
        && payload.source.versionId === version.id && payload.source.pageId === version.pageId
        ? { organizationId: payload.organizationId, pageId: version.pageId, versionId: version.id,
          attachmentId, origin: payload.source.origin } : null
      if (!task || task.attachmentId !== attachmentId || task.organizationId !== payload.organizationId
        || task.versionId !== version.id || task.pageId !== version.pageId) continue
      await enqueueQueueJob(prisma, { topic: DOCUMENT_INDEX_TOPIC, payload: task,
        idempotencyKey: `kb-extract:${version.pageId}:${version.id}:ready:${payload.extractionId}` })
    }
    cursor = versions.at(-1)!.id
  }
}
