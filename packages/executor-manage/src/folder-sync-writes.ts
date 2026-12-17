import { createHash } from 'node:crypto'

import type { Prisma, PrismaClient } from '@prisma/client'
import {
  archivePageInTransaction,
  documentRendition,
  isKnowledgeConflictError,
  KnowledgeArchiveSubtreeChangedError,
  KnowledgePageRevisionConflictError,
  lockNativePage,
  markdownToDocumentHtml,
  movePageInTransaction,
  updatePageInTransaction,
} from '@nessie/knowledge'
import type {
  FolderSyncArchiveRequest,
  FolderSyncArchiveResponse,
  FolderSyncCreatePageRequest,
  FolderSyncMoveRequest,
  FolderSyncOperation,
  FolderSyncPageResponse,
  FolderSyncWriteDocumentRequest,
  FolderSyncWriteOutcome,
} from '@nessie/schemas'

import {
  admitFolderSyncRequest,
  signedPayloadOf,
  type FolderSyncAdmission,
} from './folder-sync-authority.js'
import { folderSyncError } from './folder-sync-errors.js'
import { mirroredPageWhere, readMirroredPages } from './folder-sync-projection.js'
import {
  folderSyncConflict,
  folderSyncDescendantHash,
  folderSyncOperationDigest,
  loadMirrored,
  readFolderSyncReceipt,
  readObservedSyncDigest,
  readMirroredPage,
  requireMirroredPage,
  requireOperationKey,
  revisionChangeReason,
  runReceiptedWrite,
  settleFolderSyncReceiptInTransaction,
  writeTransaction,
  type FolderSyncReceiptResult,
  type FolderSyncWriteDeps,
} from './folder-sync-write-support.js'

/**
 * The sync writes of plan §4.3 and the contract's "Write outcomes": a
 * document's Markdown, a new folder or document, a move with its rename, and
 * an archive that keeps its bytes. Every one is conditional on the page's
 * revision under `lockNativePage` (taken by the canonical writer or, for a
 * document, before its outcome is decided), answers by hash before writing
 * anything (`already_current`, `remote_only`), and is receipted (see
 * `folder-sync-write-support.ts`). Lock order follows amendment A13: the
 * receipt claim, then the writer's own locks (the page, then the tree for a
 * move or an archive), then the journal last.
 */

type Signed = { connectionEpoch: string; executorId: string; observedAt: string; signature: string }

const admitWrite = (
  prisma: PrismaClient, deps: FolderSyncWriteDeps, body: Signed & { operation: FolderSyncOperation }, now?: Date,
) => admitFolderSyncRequest(prisma, deps, { ...body, payload: signedPayloadOf(body) }, now)

const sha256 = (text: string): string => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`

const actorOf = (admission: FolderSyncAdmission) => ({
  type: 'user' as const, id: admission.sync.ownerUserId, executorId: admission.executor.id,
})

const pathMatches = (pathId: string, bodyId: string): void => {
  if (pathId !== bodyId) throw folderSyncError('ENVELOPE_INVALID', 'The body names another page than the path.')
}

const refuseReadOnly = (reason: string | null): never => {
  throw folderSyncError('READ_ONLY', 'This page is read-only on this computer.', { reason })
}

/** Answer a receipted write, or rethrow a stored step that is not an answer. */
const answerOf = <T>(result: FolderSyncReceiptResult): T => {
  if (!('response' in result)) throw folderSyncError('UNAVAILABLE', 'This write is still in progress.')
  return result.response as T
}

/** Revision and conflict errors from the canonical writers, as the contract's 409. */
const mapWriterError = async (
  prisma: PrismaClient, deps: FolderSyncWriteDeps, admission: FolderSyncAdmission,
  pageId: string, baseRevision: number, error: unknown,
): Promise<never> => {
  if (error instanceof KnowledgePageRevisionConflictError) {
    return folderSyncConflict(prisma, deps, admission, pageId, await revisionChangeReason(prisma, pageId, baseRevision))
  }
  if (error instanceof KnowledgeArchiveSubtreeChangedError) {
    return folderSyncConflict(prisma, deps, admission, pageId, 'subtree_changed')
  }
  if (error instanceof BaseUnknown) return folderSyncConflict(prisma, deps, admission, pageId, 'base_unknown')
  if (error instanceof PageGone) throw folderSyncError('NOT_FOUND', 'The page is not in this mirror.')
  if (isKnowledgeConflictError(error)) {
    // A cycle, a moved-away parent: the client's picture of the tree is stale.
    if (/below itself/.test((error as Error).message)) {
      return folderSyncConflict(prisma, deps, admission, pageId, 'head_changed')
    }
    return refuseReadOnly('no_write_access')
  }
  throw error
}

class BaseUnknown extends Error {}
class PageGone extends Error {}

const hashOfBody = (body: string | null): string => `sha256:${documentRendition(body).sha256}`

/** `POST …/sync/pages/:pageId/document`. */
export const writeFolderSyncDocument = async (
  prisma: PrismaClient,
  deps: FolderSyncWriteDeps,
  pathPageId: string,
  body: FolderSyncWriteDocumentRequest,
  now?: Date,
): Promise<FolderSyncPageResponse> => {
  pathMatches(pathPageId, body.pageId)
  const operationKey = requireOperationKey(body.operationKey)
  const admission = await admitWrite(prisma, deps, body, now)
  const key = { executorId: admission.executor.id, operationKey, digest: folderSyncOperationDigest(body) }
  const replay = await readFolderSyncReceipt(prisma, key)
  if (replay) return answerOf(replay)
  const target = await requireMirroredPage(prisma, deps, admission, body.pageId)
  if (target.page.record.kind !== 'document') {
    if (target.page.record.kind === 'spreadsheet') refuseReadOnly('spreadsheet')
    throw folderSyncError('ENVELOPE_INVALID', 'Only a document takes Markdown.')
  }
  if (target.described.readOnly) refuseReadOnly(target.described.readOnlyReason)
  const html = markdownToDocumentHtml(body.markdown)
  const submitted = new Set([sha256(body.markdown), hashOfBody(html)])
  const organizationId = admission.executor.organizationId
  try {
    const result = await deps.withActorContext(admission.actorContext, () =>
      runReceiptedWrite(prisma, key, async (tx) => {
        await lockNativePage(tx, organizationId, body.pageId, 'update')
        const row = await tx.knowledgePage.findFirst({
          where: { id: body.pageId, organizationId, deletedAt: null },
          select: { status: true, revision: true },
        })
        if (!row || row.status === 'archived') throw new PageGone()
        const latest = await tx.knowledgePageVersion.findFirst({
          where: { pageId: body.pageId, supersededDraft: false },
          orderBy: [{ versionNumber: 'desc' }, { draftRevision: 'desc' }], select: { id: true, body: true },
        })
        let outcome: FolderSyncWriteOutcome
        if (latest && submitted.has(hashOfBody(latest.body))) {
          outcome = 'already_current'
        } else {
          const base = body.baseVersionId
            ? await tx.knowledgePageVersion.findFirst({
              where: { id: body.baseVersionId, pageId: body.pageId },
              select: { id: true, body: true, draftRevision: true },
            })
            : null
          if (body.baseVersionId && !base) throw new BaseUnknown()
          const originalHash = base && latest
            ? await readObservedSyncDigest(tx, { id: body.pageId, organizationId, revision: row.revision },
              body.baseRevision, base, 'document', () => hashOfBody(base.body)) : null
          if (originalHash && submitted.has(originalHash)) {
            outcome = 'remote_only'
          } else {
            if (row.revision !== body.baseRevision) throw new KnowledgePageRevisionConflictError(row.revision)
            await updatePageInTransaction(tx, deps.knowledgeOptions, body.pageId, {
              organizationId, body: html, changeComment: body.changeComment, expectedRevision: body.baseRevision,
              authorType: 'user', authorId: admission.sync.ownerUserId, actorExecutorId: admission.executor.id,
            })
            outcome = 'written'
          }
        }
        const page = await readMirroredPage(tx, deps, admission, target.mirrored, body.pageId)
        if (!page) throw new PageGone()
        return { response: { outcome, page: page.described } }
      }))
    return answerOf(result)
  } catch (error) {
    return mapWriterError(prisma, deps, admission, body.pageId, body.baseRevision, error)
  }
}

/** `POST …/sync/pages`: a folder or a document, idempotent by `pageKey`. */
export const createFolderSyncPage = async (
  prisma: PrismaClient,
  deps: FolderSyncWriteDeps,
  body: FolderSyncCreatePageRequest,
  now?: Date,
): Promise<FolderSyncPageResponse> => {
  const admission = await admitWrite(prisma, deps, body, now)
  const mirrored = await loadMirrored(prisma, admission)
  const space = mirrored.spaces.get(body.spaceId)
  if (!space) throw folderSyncError('NOT_FOUND', 'The space is not in this mirror.')
  if (!space.writable) refuseReadOnly('no_write_access')
  if (body.parentPageId) {
    const parent = await readMirroredPage(prisma, deps, admission, mirrored, body.parentPageId)
    if (!parent || parent.page.record.kind !== 'folder' || parent.page.record.spaceId !== body.spaceId) {
      throw folderSyncError('NOT_FOUND', 'The parent folder is not in this mirror.')
    }
    if (parent.described.readOnly) refuseReadOnly(parent.described.readOnlyReason)
  }
  const request = signedPayloadOf(body) as Record<string, unknown>
  delete request.connectionEpoch
  delete request.observedAt
  const input = {
    organizationId: admission.executor.organizationId, projectId: space.projectId, spaceId: body.spaceId,
    parentPageId: body.parentPageId, kind: body.kind, title: body.title,
    ...(body.kind === 'document' ? { body: markdownToDocumentHtml(body.markdown) } : {}),
    authorType: 'user' as const, authorId: admission.sync.ownerUserId, createdBy: admission.sync.ownerUserId,
    actorExecutorId: admission.executor.id,
  }
  const created = await deps.withActorContext(admission.actorContext, () => writeTransaction(prisma, (tx) =>
    deps.createPageWithReceipt(tx, admission.actorContext, body.pageKey, request, input, async () => undefined)))
  if (created.kind === 'conflict') throw folderSyncError('OPERATION_MISMATCH', 'This page key names another request.')
  const pageId = created.receipt.pageId
  const mirroredNow = await loadMirrored(prisma, admission)
  const page = pageId ? await readMirroredPage(prisma, deps, admission, mirroredNow, pageId) : null
  if (!page) throw folderSyncError('NOT_FOUND', 'The page this key created is no longer in this mirror.')
  return { outcome: 'created', page: page.described }
}

/**
 * `POST …/sync/pages/:pageId/move`: parent and title in one request. A move
 * and a rename are each one canonical writer (`movePage`, `updatePage`), and
 * each journals as its last step, so a request that does both runs them as
 * two receipted steps: the rename stores `{ pending: renamed, revision }` and
 * the move continues from that revision — a retry after a crash between them
 * resumes rather than renaming twice. A move to another space is not synced
 * in v1 (it is a Documents transfer, with its own checks): `READ_ONLY`.
 */
export const moveFolderSyncPage = async (
  prisma: PrismaClient,
  deps: FolderSyncWriteDeps,
  pathPageId: string,
  body: FolderSyncMoveRequest,
  now?: Date,
): Promise<FolderSyncPageResponse> => {
  pathMatches(pathPageId, body.pageId)
  const admission = await admitWrite(prisma, deps, body, now)
  const key = {
    executorId: admission.executor.id, operationKey: body.operationKey, digest: folderSyncOperationDigest(body),
  }
  let stored = await readFolderSyncReceipt(prisma, key)
  if (stored && 'response' in stored) return stored.response as FolderSyncPageResponse
  const target = await requireMirroredPage(prisma, deps, admission, body.pageId)
  // As for content (R1): a spreadsheet, a lossy document or a published-only
  // page is not renamed or moved from a computer either.
  if (target.described.readOnly) refuseReadOnly(target.described.readOnlyReason)
  if (body.spaceId !== target.page.record.spaceId) {
    throw folderSyncError('READ_ONLY', 'Move a page to another space in Nessie.', { reason: 'other_space' })
  }
  if (body.parentPageId) {
    const parent = await readMirroredPage(prisma, deps, admission, target.mirrored, body.parentPageId)
    if (!parent || parent.page.record.kind !== 'folder' || parent.page.record.spaceId !== body.spaceId) {
      throw folderSyncError('NOT_FOUND', 'The parent folder is not in this mirror.')
    }
  }
  const organizationId = admission.executor.organizationId
  const record = target.page.record
  const renames = stored === null && body.title !== record.title
  const moves = body.parentPageId !== record.parentPageId || (stored !== null && 'pending' in stored)
  const answer = async (tx: Prisma.TransactionClient, outcome: FolderSyncWriteOutcome) => {
    const page = await readMirroredPage(tx, deps, admission, target.mirrored, body.pageId)
    if (!page) throw new PageGone()
    return { response: { outcome, page: page.described } }
  }
  try {
    if (!renames && !moves) {
      return answerOf(await runReceiptedWrite(prisma, key, (tx) => answer(tx, 'already_current')))
    }
    let revision = stored && 'pending' in stored ? stored.pending.revision : body.baseRevision
    if (renames) {
      stored = await deps.withActorContext(admission.actorContext, () => runReceiptedWrite(prisma, key, async (tx) => {
        const renamed = await updatePageInTransaction(tx, deps.knowledgeOptions, body.pageId, {
          organizationId, title: body.title, expectedRevision: body.baseRevision,
          authorType: 'user', authorId: admission.sync.ownerUserId, actorExecutorId: admission.executor.id,
        })
        if (!renamed) throw new PageGone()
        if (!moves) return answer(tx, 'written')
        return { pending: { stage: 'renamed' as const, revision: renamed.revision } }
      }))
      if ('response' in stored) return stored.response as FolderSyncPageResponse
      revision = stored.pending.revision
    }
    const move = async (tx: Prisma.TransactionClient) => {
      const page = await movePageInTransaction(tx, {
        organizationId, pageId: body.pageId, parentPageId: body.parentPageId, expectedRevision: revision,
        actor: actorOf(admission),
      })
      if (!page) throw new PageGone()
      return answer(tx, 'written')
    }
    if (stored === null) return answerOf(await runReceiptedWrite(prisma, key, move))
    // The rename claimed the receipt: lock it, so a duplicate of this request
    // waits here and then finds it answered, and continue from its revision.
    return answerOf(await writeTransaction(prisma, async (tx) => {
      const [receipt] = await tx.$queryRaw<Array<{ result: FolderSyncReceiptResult }>>`
        SELECT result FROM executor_folder_sync_operations
        WHERE executor_id = ${key.executorId}::uuid AND operation_key = ${key.operationKey}::uuid FOR UPDATE`
      if (receipt && 'response' in receipt.result) return receipt.result
      const result = await move(tx)
      await settleFolderSyncReceiptInTransaction(tx, { ...key, result })
      return result
    }))
  } catch (error) {
    return mapWriterError(prisma, deps, admission, body.pageId, body.baseRevision, error)
  }
}

/**
 * What the first application of an archive did, for the audit chain: never
 * called for a receipt replay. `heldDeleteBatchId` is the batch only when the
 * owner confirmed that batch in Nessie; a batch the daemon names that Nessie
 * did not record (confirmed on the computer) is `heldDeleteClaimed` alone.
 */
export type FolderSyncArchiveApplied = {
  archivedPageIds: string[]
  heldDeleteBatchId: string | null
  heldDeleteClaimed: boolean
}

/** `POST …/sync/pages/:pageId/archive`: archived with its subtree, its bytes kept for the purge sweep. */
export const archiveFolderSyncPage = async (
  prisma: PrismaClient,
  deps: FolderSyncWriteDeps,
  pathPageId: string,
  body: FolderSyncArchiveRequest,
  options: { now?: Date; onApplied?: (applied: FolderSyncArchiveApplied) => Promise<void> } = {},
): Promise<FolderSyncArchiveResponse> => {
  pathMatches(pathPageId, body.pageId)
  const operationKey = requireOperationKey(body.operationKey)
  const admission = await admitWrite(prisma, deps, body, options.now)
  const key = { executorId: admission.executor.id, operationKey, digest: folderSyncOperationDigest(body) }
  const replay = await readFolderSyncReceipt(prisma, key)
  if (replay) return answerOf(replay)
  const target = await requireMirroredPage(prisma, deps, admission, body.pageId)
  if (target.described.readOnly) refuseReadOnly(target.described.readOnlyReason)
  const organizationId = admission.executor.organizationId
  const applied: { pageIds: string[] | null } = { pageIds: null }
  let answer: FolderSyncArchiveResponse
  try {
    answer = answerOf(await runReceiptedWrite(prisma, key, async (tx) => {
      const archived = await archivePageInTransaction(tx, organizationId, body.pageId, {
        expectedRevision: body.baseRevision,
        expectedDescendantCount: body.descendantCount,
        // Every page the archive would take must be one this computer shows:
        // an agent-private, excluded or undisclosed child is never
        // archived (and later purged) by a delete on a computer that never saw it.
        admitLivePages: async (pageIds) => {
          const { pages } = await readMirroredPages(tx, deps, {
            viewer: admission.viewer,
            where: {
              organizationId, id: { in: [...pageIds] },
              ...mirroredPageWhere([...target.mirrored.spaces.keys()]),
            },
          })
          const shown = new Set(pages.map((page) => page.record.id))
          if (pageIds.some((id) => !shown.has(id))) refuseReadOnly('no_write_access')
          const descendants = pages.filter((page) => page.record.id !== body.pageId).map((page) => page.record)
          if (folderSyncDescendantHash(descendants) !== body.descendantHash) {
            throw new KnowledgeArchiveSubtreeChangedError(descendants.length)
          }
        },
        actor: actorOf(admission),
      })
      if (!archived) throw new PageGone()
      applied.pageIds = archived.archivedPageIds
      return { response: { archivedPageIds: archived.archivedPageIds } }
    }))
  } catch (error) {
    return mapWriterError(prisma, deps, admission, body.pageId, body.baseRevision, error)
  }
  // Committed by this call (a raced duplicate answered from the receipt instead).
  if (applied.pageIds && options.onApplied) {
    const batch = body.heldDeleteBatchId ?? null
    const confirmedInNessie = batch !== null && admission.sync.heldDeletesDecision === 'confirm'
      && admission.sync.heldDeletesBatchId === batch
    await options.onApplied({
      archivedPageIds: applied.pageIds,
      heldDeleteBatchId: confirmedInNessie ? batch : null,
      heldDeleteClaimed: batch !== null,
    })
  }
  return answer
}
