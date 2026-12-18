import { createHash } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import type {
  CreatePageInput,
  KnowledgePageRecord,
  MarkdownProjection,
  NativeKnowledgeProviderOptions,
} from '@nessie/knowledge'
import {
  canonicalExecutorJson,
  canonicalFolderSyncDescendantRevisions,
  type AuthorizedActionContext,
  type FolderSyncConflictErrorReason,
  type FolderSyncPageResponse,
  type SyncPage,
} from '@nessie/schemas'

import type { FolderSyncAdmission } from './folder-sync-authority.js'
import { folderSyncError } from './folder-sync-errors.js'
import {
  describePage,
  listMirroredSpaces,
  mirroredPageWhere,
  readMirroredPages,
  type MirroredSpaces,
  type ReadablePage,
} from './folder-sync-projection.js'
import type { FolderSyncReadDeps } from './folder-sync-snapshot.js'

/**
 * What every sync write shares: the operation receipt (A2), the target page
 * as the owner may write it, and the 409 that carries the head that won.
 *
 * **Receipts.** A write's receipt is read first — after the signature, the
 * epoch and the owner's live authority, before the CAS and before an upload
 * session must exist: the same key and digest answer the stored result, the
 * same key with another digest is `OPERATION_MISMATCH`. Otherwise the write's
 * own transaction claims the key with `INSERT … ON CONFLICT DO NOTHING` as its
 * first statement — a concurrent duplicate waits on that insert and then reads
 * the committed receipt — does its work, and settles the receipt's result last
 * (an update of the row it inserted, which waits on nothing). A refused write
 * rolls its claim back, so only effects are receipted.
 */

/** Creates a page and its creation receipt in the caller's transaction (the API's one implementation). */
export type CreatePageWithReceiptInTransaction = (
  tx: Prisma.TransactionClient,
  actor: AuthorizedActionContext,
  key: string,
  body: Record<string, unknown>,
  input: CreatePageInput,
  onCreated: (tx: Prisma.TransactionClient, page: KnowledgePageRecord) => Promise<void>,
  preparedMarkdown?: MarkdownProjection | null,
) => Promise<{ receipt: { pageId: string | null }; page: KnowledgePageRecord | null; kind: 'created' | 'replayed' | 'conflict' }>

export type FolderSyncWriteDeps = FolderSyncReadDeps & {
  /** The API's native provider options: the hooks every canonical writer runs. */
  knowledgeOptions: NativeKnowledgeProviderOptions
  /** Scope canonical writer hooks to the freshly admitted owner's user and team. */
  withActorContext: <T>(actor: AuthorizedActionContext, operation: () => Promise<T>) => Promise<T>
  createPageWithReceipt: CreatePageWithReceiptInTransaction
}

/** A receipt's stored result: an answer, or the step a two-step write reached. */
export type FolderSyncReceiptResult =
  | { response: FolderSyncPageResponse | { archivedPageIds: string[] } }
  | { pending: { stage: 'renamed'; revision: number } }

/** The digest a receipt keeps: the body without its signature and connection fields. */
export const folderSyncOperationDigest = (body: Record<string, unknown>): string => {
  const request = { ...body }
  delete request.signature
  delete request.connectionEpoch
  delete request.observedAt
  return `sha256:${createHash('sha256').update(canonicalExecutorJson(request)).digest('hex')}`
}

export const folderSyncDescendantHash = (pages: readonly { id: string; revision: number }[]): string =>
  `sha256:${createHash('sha256').update(canonicalFolderSyncDescendantRevisions(pages)).digest('hex')}`

export const requireOperationKey = (operationKey: string | undefined): string => {
  if (!operationKey) throw folderSyncError('ENVELOPE_INVALID', 'A sync write carries an operationKey.')
  return operationKey
}

/** Receipt lookup first: the stored result, null when unknown, or `OPERATION_MISMATCH`. */
export const readFolderSyncReceipt = async (
  client: PrismaClient | Prisma.TransactionClient,
  input: { executorId: string; operationKey: string; digest: string },
): Promise<FolderSyncReceiptResult | null> => {
  const row = await client.executorFolderSyncOperation.findUnique({
    where: { executorId_operationKey: { executorId: input.executorId, operationKey: input.operationKey } },
  })
  if (!row) return null
  if (row.requestDigest !== input.digest) {
    throw folderSyncError('OPERATION_MISMATCH', 'This operation key names another request.')
  }
  return row.result as FolderSyncReceiptResult
}

/** Thrown inside a write's transaction when a duplicate committed the key first. */
export class FolderSyncReceiptRaced extends Error {}

export const claimFolderSyncReceiptInTransaction = async (
  tx: Prisma.TransactionClient,
  input: { executorId: string; operationKey: string; digest: string },
): Promise<void> => {
  const claimed = await tx.$queryRaw<Array<{ claimed: number }>>(Prisma.sql`
    INSERT INTO executor_folder_sync_operations (executor_id, operation_key, request_digest, result)
    VALUES (${input.executorId}::uuid, ${input.operationKey}::uuid, ${input.digest}, '{"claimed":true}'::jsonb)
    ON CONFLICT (executor_id, operation_key) DO NOTHING
    RETURNING 1 AS claimed`)
  if (claimed.length === 0) throw new FolderSyncReceiptRaced()
}

export const settleFolderSyncReceiptInTransaction = async (
  tx: Prisma.TransactionClient,
  input: { executorId: string; operationKey: string; result: FolderSyncReceiptResult },
): Promise<void> => {
  await tx.executorFolderSyncOperation.update({
    where: { executorId_operationKey: { executorId: input.executorId, operationKey: input.operationKey } },
    data: { result: input.result as unknown as Prisma.InputJsonValue },
  })
}

/**
 * A sync write's transaction: indexing a version and the journal can outlast
 * Prisma's 5 s default on a busy database.
 */
export const writeTransaction = <T>(
  prisma: PrismaClient, effect: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> => prisma.$transaction(effect, { maxWait: 10_000, timeout: 60_000 })

/**
 * Runs `effect` as one receipted write; a duplicate that committed first is
 * answered from its receipt.
 */
export const runReceiptedWrite = async <T extends FolderSyncReceiptResult>(
  prisma: PrismaClient,
  key: { executorId: string; operationKey: string; digest: string },
  effect: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<FolderSyncReceiptResult> => {
  try {
    return await writeTransaction(prisma, async (tx) => {
      await claimFolderSyncReceiptInTransaction(tx, key)
      const result = await effect(tx)
      await settleFolderSyncReceiptInTransaction(tx, { ...key, result })
      return result
    })
  } catch (error) {
    if (!(error instanceof FolderSyncReceiptRaced)) throw error
    const stored = await readFolderSyncReceipt(prisma, key)
    if (!stored) throw folderSyncError('UNAVAILABLE', 'A duplicate of this write is still running.')
    return stored
  }
}

/** The mirrored page a write targets, as the owner may read it now. */
export type FolderSyncWriteTarget = {
  page: ReadablePage
  described: SyncPage
  space: MirroredSpaces['spaces'] extends Map<string, infer S> ? S : never
  mirrored: MirroredSpaces
}

export const loadMirrored = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  admission: FolderSyncAdmission,
): Promise<MirroredSpaces> => listMirroredSpaces(prisma, {
  organizationId: admission.executor.organizationId,
  ownerUserId: admission.sync.ownerUserId,
  viewer: admission.viewer,
})

/** Read one mirrored page; null when it is not (any longer) in the mirror. */
export const readMirroredPage = async (
  client: PrismaClient | Prisma.TransactionClient,
  deps: FolderSyncReadDeps,
  admission: FolderSyncAdmission,
  mirrored: MirroredSpaces,
  pageId: string,
  kind?: 'file',
): Promise<FolderSyncWriteTarget | null> => {
  const { pages } = await readMirroredPages(client, deps, {
    viewer: admission.viewer,
    where: {
      organizationId: admission.executor.organizationId, id: pageId,
      ...mirroredPageWhere([...mirrored.spaces.keys()]), kind,
    },
  })
  const page = pages[0]
  if (!page) return null
  const space = mirrored.spaces.get(page.record.spaceId)!
  return { page, space, mirrored, described: await describePage(client, deps, page, space) }
}

/** NOT_FOUND for an archived, unknown or unreachable page; sync never creates implicitly. */
export const requireMirroredPage = async (
  prisma: PrismaClient,
  deps: FolderSyncReadDeps,
  admission: FolderSyncAdmission,
  pageId: string,
): Promise<FolderSyncWriteTarget> => {
  const target = await readMirroredPage(prisma, deps, admission, await loadMirrored(prisma, admission), pageId)
  if (!target) throw folderSyncError('NOT_FOUND', 'The page is not in this mirror.')
  return target
}

const LIFECYCLE_KINDS = new Set(['page_archived', 'page_restored', 'page_published'])

/** Why the revision moved past `baseRevision`, from the page's journal rows. */
export const revisionChangeReason = async (
  prisma: PrismaClient,
  pageId: string,
  baseRevision: number,
): Promise<FolderSyncConflictErrorReason> => {
  const rows = await prisma.knowledgeChangeJournal.findMany({
    where: { pageId, revision: { gt: baseRevision } }, select: { kind: true },
  })
  return rows.some((row) => LIFECYCLE_KINDS.has(row.kind)) ? 'lifecycle_changed' : 'head_changed'
}

/** The 409 that hands the client the head that won, read after the refused write rolled back. */
export const folderSyncConflict = async (
  prisma: PrismaClient,
  deps: FolderSyncReadDeps,
  admission: FolderSyncAdmission,
  pageId: string,
  reason: FolderSyncConflictErrorReason,
): Promise<never> => {
  const current = await readMirroredPage(prisma, deps, admission, await loadMirrored(prisma, admission), pageId)
  if (!current) throw folderSyncError('NOT_FOUND', 'The page is not in this mirror.')
  throw folderSyncError('CONFLICT', 'The page changed since this write was planned.', {
    page: current.described, reason,
  })
}


const normalizeDigest = (digest: string) => digest.startsWith('sha256:') ? digest : `sha256:${digest}`

/** Resolve the bytes that the mirror observed at its page revision. */
export const readObservedSyncDigest = async (
  tx: Prisma.TransactionClient,
  page: { id: string; organizationId: string; revision: number },
  baseRevision: number,
  base: { id: string; draftRevision?: number },
  kind: 'file' | 'document',
  readRetainedDigest: () => string | null | Promise<string | null>,
): Promise<string | null> => {
  const saved = await tx.knowledgeChangeJournal.findFirst({
    where: { organizationId: page.organizationId, pageId: page.id, revision: { lte: baseRevision },
      kind: { in: ['page_created', 'version_created'] }, versionId: { not: null } },
    orderBy: [{ revision: 'desc' }, { seq: 'desc' }],
    select: { versionId: true, draftRevision: true, fileContentHash: true, documentContentHash: true },
  })
  if (saved && saved.versionId !== base.id) return null
  const recorded = kind === 'file' ? saved?.fileContentHash : saved?.documentContentHash
  if (recorded) return normalizeDigest(recorded)
  // Old journal rows have no draft revision. Their base is still readable
  // when its first revision survives or the requested page revision is current.
  if (baseRevision !== page.revision && (saved?.draftRevision ?? 0) !== (base.draftRevision ?? 0)) return null
  const retained = await readRetainedDigest()
  return retained && normalizeDigest(retained)
}
