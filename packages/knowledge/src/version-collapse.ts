import { Prisma } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { VERSION_QUIET_WINDOW_MS } from '@nessie/schemas'

import type { KnowledgeAuthorType, UpdatePageInput } from './types.js'

/**
 * How a person's save relates to version history
 * (docs/standards/design-system.md → "Settings save as they change").
 *
 * - `autosave`: an editor saving as the person types. It collapses into that
 *   person's open version while the version is still collapsible (below), and
 *   otherwise starts a new open version.
 * - `version`: the person published, named a version or left the editor. The
 *   save collapses the same way and then seals what it wrote, so the next
 *   autosave starts a new version. With nothing new to write it only seals.
 * - absent: a writer that is not an autosaving editor — an agent tool, a
 *   rename, an upload, learning after a run. Every such write is its own,
 *   sealed version, as it always was.
 */
export type VersionIntent = 'autosave' | 'version'

export type CollapsibleVersionCandidate = {
  attachmentId: string | null
  authorId: string
  authorType: string
  createdAt: Date
  id: string
  versionNumber: number
}

/**
 * True when `latest` may be replaced by this save instead of followed by a new
 * version. Every condition fails toward keeping history:
 *
 * - it is the page's open version, so it was written by an autosave and has
 *   not been sealed since;
 * - the same person wrote it, and it is still the newest version;
 * - it was written inside the quiet window, read from its stored
 *   `created_at` (a collapse writes a fresh row), never from a timer;
 * - it is not the published version, unless the writer republishes on every
 *   save (an agent's instruction files, whose published version is the head);
 * - nothing has pinned it: a run's instruction snapshot, a body-sharing grant,
 *   source evidence, a comment's anchor, a task set's source, or the page's
 *   creation receipt. Each of those names the exact version id.
 *
 * Replacing a version gives it a new id, so a reader that pinned the old one
 * (a paginated agent read, a review's expected version) fails closed.
 */
export const isCollapsibleVersion = async (
  tx: Prisma.TransactionClient,
  input: {
    author: { id: string; type: KnowledgeAuthorType }
    latest: CollapsibleVersionCandidate | null
    now?: Date
    page: { openVersionId: string | null; publishedVersionId: string | null }
    republishes?: boolean
  },
): Promise<boolean> => {
  const { author, latest, page } = input
  if (!latest || author.type !== 'user' || page.openVersionId !== latest.id) return false
  if (latest.authorType !== 'user' || latest.authorId !== author.id) return false
  const now = input.now ?? new Date()
  if (now.getTime() - latest.createdAt.getTime() >= VERSION_QUIET_WINDOW_MS) return false
  if (!input.republishes && page.publishedVersionId === latest.id) return false
  const pinned = await tx.$queryRaw<Array<{ pinned: boolean }>>(Prisma.sql`
    SELECT (
      EXISTS (SELECT 1 FROM runs WHERE core_document_version_ids @> ARRAY[${latest.id}::uuid])
      OR EXISTS (SELECT 1 FROM disclosure_grants WHERE knowledge_version_id = ${latest.id}::uuid)
      OR EXISTS (
        SELECT 1 FROM knowledge_page_versions
        WHERE id = ${latest.id}::uuid AND jsonb_array_length(evidence) > 0
      )
      OR EXISTS (SELECT 1 FROM knowledge_page_annotations WHERE anchor_version_id = ${latest.id}::uuid)
      OR EXISTS (SELECT 1 FROM task_sets WHERE source_version_id = ${latest.id}::uuid)
      OR EXISTS (
        SELECT 1 FROM operation_receipts
        WHERE scope_kind = ${OPERATION_RECEIPT_SCOPE.KNOWLEDGE_PAGE_CREATION}
          AND status = ${latest.id}
      )
    ) AS pinned
  `)
  return pinned[0]?.pinned === false
}

/**
 * Removes the open version a save replaces. Its successor takes the same
 * version number, so history reads one version per sitting, and its chunks,
 * lineage rows and embedding admission go with it (all cascade).
 */
export const releaseCollapsedVersion = async (
  tx: Prisma.TransactionClient,
  version: CollapsibleVersionCandidate,
): Promise<number> => {
  await tx.knowledgePageVersion.delete({ where: { id: version.id } })
  return version.versionNumber
}

/**
 * The replaced version's bytes, when no version names them any more (a
 * restore reuses an attachment): the caller deletes them through
 * `FileService` once the transaction has committed, so a rollback never
 * leaves a version pointing at deleted bytes.
 */
export const supersededAttachment = async (
  tx: Prisma.TransactionClient,
  attachmentId: string | null,
): Promise<string | null> => {
  if (!attachmentId) return null
  const named = await tx.knowledgePageVersion.count({ where: { attachmentId } })
  return named === 0 ? attachmentId : null
}

/** True when `latest` is the open version this person's own autosaves wrote, however old. */
export const isOwnOpenVersion = (
  page: { openVersionId: string | null },
  latest: Pick<CollapsibleVersionCandidate, 'authorId' | 'authorType' | 'id'> | null,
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
  const stored = await tx.knowledgePage.findUnique({ where: { id: page.id }, select: { labels: true } })
  return labelNames(update.labels) !== labelNames(stored?.labels ?? [])
}
