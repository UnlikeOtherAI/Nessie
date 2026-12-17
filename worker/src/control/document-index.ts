import type { PrismaClient } from '@prisma/client'
import type { ModelClient } from '@nessie/runtime'
import { classifyUpload, knowledgeEmbeddingJobKey, prepareDocumentSections,
  replaceKnowledgePageVersionChunks } from '@nessie/knowledge'
import { DOCUMENT_SOURCE_MAX_BYTES, KNOWLEDGE_EMBED_TOPIC, type KnowledgeExtractJobPayload } from '@nessie/schemas'
import { enqueueQueueJob } from '../queue.js'
import { readNormalizedDocumentPrefix, waitForDocumentPreparation } from '../documents/index-prefix.js'

/** New file saves share extraction/OCR with previews and research; library indexing keeps its bounded projection. */
export const executeDocumentIndexJob = async (deps: {
  prisma: PrismaClient; jobId: string; modelClient?: Pick<ModelClient, 'embeddingModel'>; signal?: AbortSignal
}, payload: KnowledgeExtractJobPayload): Promise<void> => {
  const { prisma } = deps
  const page = await prisma.knowledgePage.findFirst({ where: { id: payload.pageId,
    organizationId: payload.organizationId, kind: 'file', deletedAt: null },
    select: { id: true, organizationId: true, projectId: true, teamId: true, channelId: true,
      threadId: true, userId: true, visibility: true, sensitivityTier: true, privateToAgentId: true, taskId: true } })
  if (!page) return
  const version = await prisma.knowledgePageVersion.findFirst({ where: {
    id: payload.versionId, pageId: payload.pageId, attachmentId: payload.attachmentId,
  }, select: { id: true } })
  if (!version) return
  const file = await prisma.attachment.findFirst({
    where: { id: payload.attachmentId, organizationId: payload.organizationId } })
  if (!file || file.sizeBytes > BigInt(DOCUMENT_SOURCE_MAX_BYTES)
    || classifyUpload(file.filename, file.mime) === 'unsupported') return
  const extraction = await prepareDocumentSections(prisma, file, { kind: 'knowledge', pageId: page.id,
    versionId: version.id, origin: payload.origin, allowExternalProcessing: true }, true)
  await waitForDocumentPreparation(prisma, extraction.id, deps.signal)
  const text = await readNormalizedDocumentPrefix(prisma, extraction.id)
  if (!text) return
  await prisma.$transaction(async tx => {
    // Serialize the final attachment check with replacement of the draft.
    await tx.$queryRaw`SELECT id FROM knowledge_page_versions WHERE id = ${version.id}::uuid FOR NO KEY UPDATE`
    // The source may have been removed or converted during asynchronous preparation.
    const current = await tx.knowledgePageVersion.findFirst({ where: { id: version.id, pageId: page.id,
      attachmentId: file.id, page: { organizationId: payload.organizationId, kind: 'file', deletedAt: null } },
    select: { draftRevision: true } })
    if (!current) return
    const written = await replaceKnowledgePageVersionChunks(tx, { page, version: { id: version.id, body: text } })
    if (!written && !await tx.knowledgePageChunk.count({ where: { versionId: version.id } })) return
    const key = knowledgeEmbeddingJobKey(page.id, version.id, deps.modelClient?.embeddingModel ?? 'unresolved')
    if (!current.draftRevision && await tx.queueJob.count({ where: { topic: KNOWLEDGE_EMBED_TOPIC,
      idempotencyKey: { startsWith: key }, status: { in: ['pending', 'processing'] } } })) return
    await enqueueQueueJob(tx, { topic: KNOWLEDGE_EMBED_TOPIC,
      idempotencyKey: `${key}:draft:${current.draftRevision}:document-index:${deps.jobId}`,
      payload: { organizationId: payload.organizationId, pageId: page.id,
        versionId: version.id, draftRevision: current.draftRevision, origin: payload.origin } })
  })
}
