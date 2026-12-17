import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { KNOWLEDGE_DRAFT_FILE_CLEANUP_TOPIC } from '@nessie/schemas'

import type { KnowledgeAuthorType, UpdatePageInput } from './types.js'

/** Autosave keeps the editor's own draft open. A version save seals the sitting. */
export type VersionIntent = 'autosave' | 'version'

/**
 * The replaced version's bytes, when no version names them any more (a
 * restore reuses an attachment): the caller deletes them through
 * `FileService` once the transaction has committed, so a rollback never
 * leaves a version pointing at deleted bytes.
 */
export const supersededAttachment = async (
  tx: Prisma.TransactionClient,
  attachmentId: string | null,
  page: { id: string; revision: number; organizationId: string },
  actor: { authorId: string; authorType: KnowledgeAuthorType },
): Promise<string | null> => {
  if (!attachmentId || await tx.knowledgePageVersion.count({ where: { attachmentId } })) return null
  // A page drawer owns its files independently of the version that used them.
  const file = await tx.attachment.findFirst({
    where: { id: attachmentId, organizationId: page.organizationId, knowledgePageId: null },
    select: { id: true },
  })
  if (!file) return null
  // Commit the retry intent with the edit. The synchronous caller may have
  // already removed the attachment by the time the worker handles this.
  await enqueueQueueJob(tx, {
    topic: KNOWLEDGE_DRAFT_FILE_CLEANUP_TOPIC,
    idempotencyKey: `draft-file-cleanup:${page.id}:${page.revision + 1}:${attachmentId}`,
    payload: { attachmentId, organizationId: page.organizationId,
      actorId: actor.authorId, actorType: actor.authorType },
  })
  return attachmentId
}

/** True when `latest` is the open version this person's own autosaves wrote, however old. */
export const isOwnOpenVersion = (
  page: { openVersionId: string | null },
  latest: { authorId: string; authorType: string; id: string } | null,
  author: { id: string; type: KnowledgeAuthorType },
): boolean => Boolean(latest) && page.openVersionId === latest?.id
  && author.type === 'user' && latest?.authorType === 'user' && latest.authorId === author.id

const labelNames = (labels: readonly string[]): string =>
  JSON.stringify([...new Set(labels.map((label) => label.trim()).filter(Boolean))].sort())

/**
 * An autosaving editor sends the whole object every time, so presence is not
 * change: this says whether the save differs from what the page holds. A
 * named version (`version` with a comment) always writes, since naming it is
 * the point.
 */
export const autosaveChangesContent = async (
  tx: Prisma.TransactionClient,
  input: {
    latest: { body: string | null; bodyRef: string | null } | null
    page: { id: string; summary: string | null; title: string }
    update: Pick<UpdatePageInput,
      'baseVersionId' | 'basisScopes' | 'body' | 'bodyRef' | 'changeComment' | 'disclosureSources'
      | 'labels' | 'summary' | 'title' | 'versionIntent'>
  },
): Promise<boolean> => {
  const { latest, page, update } = input
  if (update.versionIntent === 'version' && update.changeComment) return true
  if (update.baseVersionId !== undefined || update.basisScopes !== undefined
    || update.disclosureSources !== undefined) return true
  if (update.body !== undefined && update.body !== (latest?.body ?? null)) return true
  if (update.bodyRef !== undefined && update.bodyRef !== (latest?.bodyRef ?? null)) return true
  if (update.title !== undefined && update.title !== page.title) return true
  if (update.summary !== undefined && update.summary !== page.summary) return true
  if (update.labels === undefined) return false
  const stored = await tx.pageLabel.findMany({ where: { pageId: page.id }, select: { name: true } })
  return labelNames(update.labels) !== labelNames(stored.map((label) => label.name))
}
