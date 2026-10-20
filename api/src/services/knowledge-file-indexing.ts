import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { isExtractableUpload } from '@nessie/knowledge'
import { KNOWLEDGE_EXTRACT_TOPIC } from '@nessie/schemas'
import { requireApiKnowledgeInferenceOrigin } from './knowledge-inference-origin.js'

export type KnowledgeFileExtractionInput = {
  organizationId: string
  pageId: string
  versionId: string
  attachmentId: string
  filename: string
  mime: string
}

/** File rows and extraction admission can share the creating transaction. */
export const enqueueKnowledgeFileExtraction = async (
  prisma: Prisma.TransactionClient, input: KnowledgeFileExtractionInput,
): Promise<void> => {
  if (!isExtractableUpload(input.filename, input.mime)) return
  const origin = await requireApiKnowledgeInferenceOrigin(prisma, input, 'knowledge-file-indexer')
  await enqueueQueueJob(prisma, {
    idempotencyKey: `kb-extract:${input.pageId}:${input.versionId}`,
    payload: { organizationId: input.organizationId, pageId: input.pageId, versionId: input.versionId,
      attachmentId: input.attachmentId, origin },
    topic: KNOWLEDGE_EXTRACT_TOPIC,
  })
}
