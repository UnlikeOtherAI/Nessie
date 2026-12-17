import type { PrismaClient } from '@prisma/client'
import type { ModelClient } from '@nessie/runtime'
import { classifyUpload, knowledgeEmbeddingJobKey, prepareDocumentSections,
  replaceKnowledgePageVersionChunks } from '@nessie/knowledge'
import { DOCUMENT_SOURCE_MAX_BYTES, KNOWLEDGE_EMBED_TOPIC, type KnowledgeExtractJobPayload } from '@nessie/schemas'
import { enqueueQueueJob } from '../queue.js'
import { lockFileIndexTargets, readIndexableFilePage } from './document-index-targets.js'
import { readNormalizedDocumentPrefix, waitForDocumentPreparation } from '../documents/index-prefix.js'

/** New file saves share extraction/OCR with previews and research; library indexing keeps its bounded projection. */
export const executeDocumentIndexJob = async (deps: {
  prisma: PrismaClient; jobId: string; modelClient?: Pick<ModelClient, 'embeddingModel'>; signal?: AbortSignal
}, payload: KnowledgeExtractJobPayload): Promise<void> => {
  const { prisma } = deps
  const page = await readIndexableFilePage(prisma, payload)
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
    const targets = await lockFileIndexTargets(tx, payload)
    if (!targets) return
    for (const version of targets.versions) {
      const written = await replaceKnowledgePageVersionChunks(tx, {
        page: targets.page, version: { id: version.id, body: text },
      })
      if (!written && !await tx.knowledgePageChunk.count({ where: { versionId: version.id } })) continue
      const key = knowledgeEmbeddingJobKey(page.id, version.id, deps.modelClient?.embeddingModel ?? 'unresolved')
      if (!version.draftRevision && await tx.queueJob.count({ where: { topic: KNOWLEDGE_EMBED_TOPIC,
        idempotencyKey: { startsWith: key }, status: { in: ['pending', 'processing'] } } })) continue
      await enqueueQueueJob(tx, { topic: KNOWLEDGE_EMBED_TOPIC,
        idempotencyKey: `${key}:draft:${version.draftRevision}:document-index:${deps.jobId}`,
        payload: { organizationId: payload.organizationId, pageId: page.id,
          versionId: version.id, draftRevision: version.draftRevision, origin: payload.origin } })
    }
  })
}
