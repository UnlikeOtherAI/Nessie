import type { Prisma } from '@prisma/client'
import { invalidateKnowledgePublication } from './publication-review.js'
import { versionInclude } from './native-mappers.js'
import {
  crossesDocumentTriggerBaseline, detachLegacyCopySource, documentSaveTime, rememberRetiredDocumentDigest,
  rememberRetiredFileDigest,
} from './draft-history.js'

type DraftHead = { id: string; versionNumber: number; draftRevision: number }
type DraftPage = { id: string; organizationId: string; kind: string; publishedVersionId: string | null }
type WritableDraftPage = DraftPage & { projectId: string; spaceId: string }

export const activeDraft = <T extends DraftHead>(page: DraftPage, latest: T | null): T | null =>
  (page.kind === 'document' || page.kind === 'file') && latest?.id !== page.publishedVersionId
    ? latest : null

/** FK-backed pins take KEY SHARE. Wait for them before deciding whether to retain the old bytes. */
const isPinned = async (tx: Prisma.TransactionClient, id: string): Promise<boolean> => {
  await tx.$queryRaw`SELECT id FROM knowledge_page_versions WHERE id = ${id}::uuid FOR UPDATE`
  const [row] = await tx.$queryRaw<Array<{ pinned: boolean }>>`
    SELECT (
      EXISTS (SELECT 1 FROM knowledge_page_versions WHERE id = ${id}::uuid AND draft_pinned)
      OR EXISTS (SELECT 1 FROM run_core_document_snapshots WHERE version_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM run_document_sessions s
        JOIN knowledge_page_versions v ON v.page_id = s.page_id AND v.attachment_id = s.attachment_id
        WHERE v.id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM disclosure_grants WHERE knowledge_version_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM knowledge_document_evidence WHERE version_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM knowledge_page_annotations WHERE anchor_version_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM task_sets WHERE source_version_id = ${id}::uuid)
      OR EXISTS (SELECT 1 FROM knowledge_page_creation_receipts WHERE created_version_id = ${id}::uuid)
    ) AS pinned
  `
  return row?.pinned !== false
}

type Content = Pick<Prisma.KnowledgePageVersionUncheckedCreateInput,
  'attachmentId' | 'authorId' | 'authorType' | 'body' | 'bodyRef' | 'changeComment'
  | 'origin' | 'sourceContentHash' | 'trust' | 'draftPinned'> & {
  /** What is replaced stays whole, for whoever wants it back (`page-steps.ts`). */
  keepReplaced?: boolean
}

/**
 * Called under the page's write lock. Most edits advance the same row. A
 * durable pin keeps its exact row, disclosure and attachment, while the new
 * head takes the same display number with the next draft revision.
 */
export const writeDraft = async (
  tx: Prisma.TransactionClient,
  page: WritableDraftPage,
  latest: (DraftHead & { attachmentId: string | null; body: string | null }) | null,
  { keepReplaced, ...content }: Content,
) => {
  const createdAt = await documentSaveTime(tx, page.projectId)
  if (latest) await invalidateKnowledgePublication(tx, page)
  const draft = activeDraft(page, latest)
  const draftRevision = draft ? (draft.draftRevision ?? 0) + 1 : 0
  if (draft) {
    if (page.kind === 'file' && draft.attachmentId && draft.versionNumber === 1 && !draft.draftRevision) {
      await detachLegacyCopySource(tx, page, draft.attachmentId)
    }
    if (page.kind === 'file') await rememberRetiredFileDigest(tx, page.id, draft.id)
    else await rememberRetiredDocumentDigest(tx, page, draft)
    if (!keepReplaced && !await isPinned(tx, draft.id) && !await crossesDocumentTriggerBaseline(tx, page, draft.id)) {
      const unchangedFile = page.kind === 'file' && draft.attachmentId === content.attachmentId
        && draft.body === null && content.body === null
      if (!unchangedFile) await tx.knowledgePageChunk.deleteMany({ where: { versionId: draft.id } })
      return tx.knowledgePageVersion.update({
        where: { id: draft.id },
        data: { ...content, draftRevision, createdAt },
        include: versionInclude,
      })
    }
    await tx.knowledgePageVersion.update({ where: { id: draft.id }, data: { supersededDraft: true } })
  }
  return tx.knowledgePageVersion.create({
    data: { ...content, pageId: page.id, versionNumber: draft?.versionNumber ?? (latest?.versionNumber ?? 0) + 1,
      draftRevision, createdAt },
    include: versionInclude,
  })
}
