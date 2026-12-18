import { admitKnowledgeEmbeddingSourceInTransaction } from '@nessie/db'
import type { Prisma } from '@prisma/client'
import { KnowledgeConflictError } from './errors.js'
import { replaceKnowledgePageVersionChunks, type ChunkablePage } from './native-chunks.js'
import { replaceKnowledgePageLinks } from './native-links.js'
import { isMarkdownAttachment, projectMarkdownAttachment, type MarkdownProjection } from './markdown-projection.js'
import type { KnowledgeVersionIndexedEvent, NativeKnowledgeProviderOptions } from './version-events.js'

type ExtractedFile = { body: string | null; id: string; attachmentId?: string | null }

const copyExtractedChunks = async (tx: Prisma.TransactionClient, page: ChunkablePage, from: string, to: string) =>
  tx.$executeRaw`
    INSERT INTO knowledge_page_chunks (
      page_id, version_id, chunk_index, content, content_hash, start_offset, end_offset, token_count,
      embedding, embedding_model, dims, organization_id, project_id, team_id, channel_id, thread_id,
      user_id, visibility, sensitivity_tier, private_to_agent_id, task_id, created_at, updated_at
    )
    SELECT page_id, ${to}::uuid, chunk_index, content, content_hash, start_offset, end_offset, token_count,
      embedding, embedding_model, dims, ${page.organizationId}::uuid, ${page.projectId}::uuid, ${page.teamId}::uuid,
      ${page.channelId}::uuid, ${page.threadId}::uuid, ${page.userId}::uuid, ${page.visibility}::"ThoughtVisibility",
      ${page.sensitivityTier}::"SensitivityTier", ${page.privateToAgentId}::uuid, ${page.taskId}::uuid, now(), now()
    FROM knowledge_page_chunks WHERE version_id = ${from}::uuid
    ON CONFLICT (version_id, chunk_index) DO NOTHING`

type AttachmentLookupClient = Pick<Prisma.TransactionClient, 'attachment'>

export const markdownProjectionForAttachment = async (
  client: AttachmentLookupClient,
  options: NativeKnowledgeProviderOptions,
  organizationId: string,
  attachmentId: string,
): Promise<MarkdownProjection | null> => {
  const attachment = await client.attachment.findUnique({
    where: { id: attachmentId },
    select: { filename: true, mime: true, organizationId: true },
  })
  if (!attachment || attachment.organizationId !== organizationId) {
    throw new KnowledgeConflictError('Knowledge file attachment was not found in this organization')
  }
  if (!isMarkdownAttachment(attachment)) return null
  if (!options.readMarkdownAttachment) {
    throw new KnowledgeConflictError('Markdown file versions require a FileService reader')
  }
  return projectMarkdownAttachment(options.readMarkdownAttachment, attachmentId, organizationId)
}

// The chunk write is the single indexing seam for every new version. Keeping
// links and embedding enqueueing behind its written gate preserves the
// transaction behavior while giving callers one writer hook to extend.
export const indexVersionChunks = async (
  tx: Prisma.TransactionClient,
  options: NativeKnowledgeProviderOptions,
  // `kind` is read but not required by ChunkablePage: every caller passes a
  // page row that carries it, and a caller that somehow does not is treated as
  // a content page, which is what it was before folders existed.
  page: ChunkablePage & { kind?: string },
  version: ExtractedFile & { draftRevision?: number },
  inferenceOrigin?: KnowledgeVersionIndexedEvent['inferenceOrigin'],
  replaced = false,
  extractedFrom?: ExtractedFile | null,
): Promise<void> => {
  // A folder is never indexed: it has no version to chunk, and a chunk row for
  // one would answer retrieval with a name and no content.
  // Packages are opened through their structured file tools; raw container JSON is not document prose.
  if (page.kind === 'folder' || page.kind === 'package') return
  // This written gate is shared by create/update/restore and publish. A
  // repeated publish of an already-indexed version must not rewrite chunks or
  // links that already reflect the version's body.
  const deploymentEmbedding = await admitKnowledgeEmbeddingSourceInTransaction(tx, {
    versionId: version.id, organizationId: page.organizationId,
  })
  const sameExtraction = page.kind === 'file' && version.body === null && Boolean(version.attachmentId)
    && extractedFrom?.body === null && extractedFrom.attachmentId === version.attachmentId
  const copied = sameExtraction && extractedFrom.id !== version.id
    ? await copyExtractedChunks(tx, page, extractedFrom.id, version.id) : 0
  const written = await replaceKnowledgePageVersionChunks(tx, { page, version })
  if (!written && !replaced && !copied) return
  await replaceKnowledgePageLinks(tx, {
    organizationId: page.organizationId,
    sourcePageId: page.id,
    bodyHtml: version.body,
  })
  if (deploymentEmbedding && options.onVersionChunksReplaced) {
    const keptExtraction = !written && (replaced || copied) && page.kind === 'file' && version.body === null
      && await tx.knowledgePageChunk.findFirst({ where: { versionId: version.id, embeddingModel: null },
        select: { id: true } })
    if (!written && !keptExtraction) return
    await options.onVersionChunksReplaced(tx, {
      organizationId: page.organizationId,
      pageId: page.id,
      versionId: version.id,
      ...(version.draftRevision ? { draftRevision: version.draftRevision } : {}),
      ...(inferenceOrigin !== undefined ? { inferenceOrigin } : {}),
    })
  }
}
