import { createHash } from 'node:crypto'

import type { ExecutorFolderSyncUpload, Prisma, PrismaClient } from '@prisma/client'
import { countRateLimitHit, rateLimitKeyHash } from '@nessie/db'
import {
  addFileVersionInTransaction,
  KnowledgePageRevisionConflictError,
  lockNativePage,
  markdownProjectionForAttachment,
} from '@nessie/knowledge'
import {
  FileTooLargeError,
  MultipartDigestMismatchError,
  MultipartPartMissingError,
  QuotaExceededError,
  type FileService,
} from '@nessie/runtime'
import {
  FOLDER_SYNC_MAX_FILE_BYTES,
  FOLDER_SYNC_PART_BYTES,
  FOLDER_SYNC_UPLOAD_SESSION_MS,
  FolderSyncUploadIntentSchema,
  canonicalExecutorJson,
  folderSyncPartByteLength,
  type FolderSyncPageResponse,
  type FolderSyncUploadBeginRequest,
  type FolderSyncUploadBeginResponse,
  type FolderSyncUploadCompleteRequest,
  type FolderSyncUploadIntent,
  type FolderSyncUploadPartResponse,
  type FolderSyncWriteOutcome,
} from '@nessie/schemas'

import {
  admitFolderSyncRequest,
  folderSyncAttribution,
  signedPayloadOf,
  type FolderSyncAdmission,
} from './folder-sync-authority.js'
import { parseFolderSyncEnvelope } from './folder-sync-bytes.js'
import { FOLDER_SYNC_RATE, folderSyncError } from './folder-sync-errors.js'
import { lockUploadSession, readSelectedMultipartParts, readSelectedPartKeys, resetSelectedParts,
  retireUploadParts, sweepMultipartPartAttempts, writeMultipartPart } from './folder-sync-parts.js'
import { readVersion, renderVersion } from './folder-sync-projection.js'
import {
  claimFolderSyncReceiptInTransaction,
  folderSyncConflict,
  FolderSyncReceiptRaced,
  loadMirrored,
  readFolderSyncReceipt,
  readObservedSyncDigest,
  readMirroredPage,
  requireMirroredPage,
  revisionChangeReason,
  settleFolderSyncReceiptInTransaction,
  writeTransaction,
  type FolderSyncWriteDeps,
} from './folder-sync-write-support.js'

/**
 * Resumable upload sessions (plan §4.3, the contract's "Wire"): a file is
 * begun once (`sessionKey` makes a retry resume), sent in 8 MiB parts whose
 * digests are signed in the header envelope and checked on arrival, and
 * completed once every part is in.
 *
 * Completion leases a snapshot of immutable part keys and streams them through
 * FileService outside the database transaction. The receipt transaction checks
 * the exact keys and page revision again before committing. When it refuses
 * a staged attachment, FileService releases its bytes and accounting.
 * No-op completions verify the same digest without storing an attachment.
 *
 * A completed session keeps its answer for 7 days. Part leases are shared
 * by overlapping readers and expire even when a reader crashes.
 */

export type FolderSyncUploadDeps = FolderSyncWriteDeps & {
  fileService: FileService
  /** `FileService`'s upload ceiling. */
  maxUploadBytes: number
}

export const FOLDER_SYNC_COMPLETION_LEASE_MS = 60 * 60 * 1000

type SessionResult = FolderSyncPageResponse

const sha = (value: unknown): string =>
  `sha256:${createHash('sha256').update(canonicalExecutorJson(value)).digest('hex')}`

const sessionShape = (body: FolderSyncUploadBeginRequest) => ({
  intent: body.intent, filename: body.filename, mime: body.mime, byteLength: body.byteLength, digest: body.digest,
})

const beginResponse = (session: ExecutorFolderSyncUpload): FolderSyncUploadBeginResponse => ({
  uploadId: session.id,
  partCount: session.partCount,
  partsReceived: [...session.partsReceived].sort((a, b) => a - b),
  expiresAt: session.expiresAt.toISOString(),
})

const intentOf = (session: ExecutorFolderSyncUpload): FolderSyncUploadIntent =>
  FolderSyncUploadIntentSchema.parse(session.intent)

/** The checks every intent makes against the owner's mirror; answers the space the bytes are accounted to. */
const admitIntent = async (
  prisma: PrismaClient,
  deps: FolderSyncUploadDeps,
  admission: FolderSyncAdmission,
  intent: FolderSyncUploadIntent,
): Promise<{ projectId: string; teamId: string | null; spaceId: string }> => {
  const mirrored = await loadMirrored(prisma, admission)
  if (intent.kind === 'new_version') {
    const target = await readMirroredPage(prisma, deps, admission, mirrored, intent.pageId)
    if (!target) throw folderSyncError('NOT_FOUND', 'The page is not in this mirror.')
    if (target.page.record.kind !== 'file') throw folderSyncError('UPLOAD_INVALID', 'Only a file page takes bytes.')
    if (target.described.readOnly) {
      throw folderSyncError('READ_ONLY', 'This page is read-only on this computer.', {
        reason: target.described.readOnlyReason,
      })
    }
    return { projectId: target.space.projectId, teamId: target.space.teamId ?? null, spaceId: target.space.id }
  }
  const space = mirrored.spaces.get(intent.spaceId)
  if (!space) throw folderSyncError('NOT_FOUND', 'The space is not in this mirror.')
  if (!space.writable) throw folderSyncError('READ_ONLY', 'This space is read-only.', { reason: 'no_write_access' })
  if (intent.parentPageId) {
    const parent = await readMirroredPage(prisma, deps, admission, mirrored, intent.parentPageId)
    if (!parent || parent.page.record.kind !== 'folder' || parent.page.record.spaceId !== intent.spaceId) {
      throw folderSyncError('NOT_FOUND', 'The parent folder is not in this mirror.')
    }
  }
  return { projectId: space.projectId, teamId: space.teamId ?? null, spaceId: space.id }
}

/** `POST …/sync/uploads`. Idempotent by `sessionKey`. */
export const beginFolderSyncUpload = async (
  prisma: PrismaClient,
  deps: FolderSyncUploadDeps,
  body: FolderSyncUploadBeginRequest,
  now = new Date(),
): Promise<FolderSyncUploadBeginResponse> => {
  const admission = await admitFolderSyncRequest(prisma, deps, { ...body, payload: signedPayloadOf(body) }, now)
  const where = { executorId_sessionKey: { executorId: admission.executor.id, sessionKey: body.sessionKey } }
  const existing = await prisma.executorFolderSyncUpload.findUnique({ where })
  if (existing) {
    const same = sha(sessionShape(body)) === sha({
      intent: existing.intent, filename: existing.filename, mime: existing.mime,
      byteLength: Number(existing.byteLength), digest: existing.digest,
    })
    if (!same) throw folderSyncError('OPERATION_MISMATCH', 'This session key names another upload.')
    return beginResponse(existing)
  }
  if (body.intent.kind === 'new_version' && !body.intent.operationKey) {
    throw folderSyncError('ENVELOPE_INVALID', 'A new version carries an operationKey.')
  }
  if (body.byteLength > Math.min(deps.maxUploadBytes, FOLDER_SYNC_MAX_FILE_BYTES)) {
    throw folderSyncError('TOO_LARGE', 'The file is larger than Nessie accepts.')
  }
  const scope = await admitIntent(prisma, deps, admission, body.intent)
  const quota = await deps.fileService.checkQuota({
    organizationId: admission.executor.organizationId, projectId: scope.projectId, teamId: scope.teamId,
  }, body.byteLength)
  if (!quota.allowed) throw folderSyncError('QUOTA_EXCEEDED', 'The storage for these documents is full.')
  const { uploadKey } = deps.fileService.beginMultipartStore({ organizationId: admission.executor.organizationId })
  await prisma.executorFolderSyncUpload.createMany({
    data: [{
      executorId: admission.executor.id, organizationId: admission.executor.organizationId,
      sessionKey: body.sessionKey, intent: body.intent, filename: body.filename, mime: body.mime,
      byteLength: BigInt(body.byteLength), digest: body.digest, partSize: FOLDER_SYNC_PART_BYTES,
      partCount: body.partCount, storageKey: uploadKey,
      expiresAt: new Date(now.getTime() + FOLDER_SYNC_UPLOAD_SESSION_MS),
    }],
    skipDuplicates: true,
  })
  return beginResponse(await prisma.executorFolderSyncUpload.findUniqueOrThrow({ where }))
}

/** `PUT …/sync/uploads/:uploadId/parts/:partNumber`: the raw part, its digest in the signed header. */
export const putFolderSyncUploadPart = async (
  prisma: PrismaClient,
  deps: FolderSyncUploadDeps,
  input: {
    uploadId: string
    partNumber: number
    envelopeHeader: string | string[] | undefined
    signatureHeader: string | string[] | undefined
    bytes: Buffer
  },
  now = new Date(),
): Promise<FolderSyncUploadPartResponse> => {
  const { envelope, signature } = parseFolderSyncEnvelope('upload_part', input.envelopeHeader, input.signatureHeader)
  if (envelope.uploadId !== input.uploadId || envelope.partNumber !== input.partNumber) {
    throw folderSyncError('ENVELOPE_INVALID', 'The envelope names another part.')
  }
  const admission = await admitFolderSyncRequest(prisma, deps, { ...envelope, signature, payload: envelope }, now)
  const hit = await countRateLimitHit(prisma, {
    bucket: FOLDER_SYNC_RATE.parts.bucket,
    keyHash: rateLimitKeyHash(FOLDER_SYNC_RATE.parts.bucket, admission.executor.id),
    nowMs: now.getTime(),
    rule: { max: FOLDER_SYNC_RATE.parts.max, windowMs: FOLDER_SYNC_RATE.windowMs },
  })
  if (hit.limited) throw folderSyncError('RATE_LIMITED', 'This computer is sending parts faster than Nessie accepts.')
  const session = await prisma.executorFolderSyncUpload.findFirst({
    where: { id: input.uploadId, executorId: admission.executor.id },
  })
  if (!session || (!session.completedAt && session.expiresAt <= now) || !session.storageKey) {
    throw folderSyncError('UPLOAD_EXPIRED', 'The upload session is gone; begin again.')
  }
  if (session.completedAt) return { partsReceived: [...session.partsReceived].sort((a, b) => a - b) }
  if (input.partNumber > session.partCount
    || envelope.byteLength !== folderSyncPartByteLength(Number(session.byteLength), input.partNumber)
    || input.bytes.length !== envelope.byteLength) {
    throw folderSyncError('UPLOAD_INVALID', 'The part does not have the size its session expects.')
  }
  if (`sha256:${createHash('sha256').update(input.bytes).digest('hex')}` !== envelope.digest) {
    throw folderSyncError('UPLOAD_INVALID', 'The part does not match its signed digest.')
  }
  return writeMultipartPart(prisma, deps.fileService, session, {
    partNumber: input.partNumber, bytes: input.bytes, digest: envelope.digest,
  }, now)
}

class SessionCompleted extends Error {
  constructor(readonly result: SessionResult) { super('completed') }
}
class HeadMoved extends Error {}
class PageGone extends Error {}
class BaseUnknown extends Error {}

const freeParts = async (prisma: PrismaClient, deps: FolderSyncUploadDeps, session: ExecutorFolderSyncUpload) => {
  await sweepMultipartPartAttempts(prisma, deps.fileService, new Date(), session.id).catch(() => undefined)
  if (session.hasLegacyParts && session.storageKey) {
    // Legacy numbered keys can still exist after a client resumes an upgraded session.
    await deps.fileService.abortMultipartStore({
      organizationId: session.organizationId, uploadKey: session.storageKey, partCount: session.partCount,
    }).catch(() => undefined)
  }
}

const lockOpenSession = async (tx: Prisma.TransactionClient, sessionId: string, now: Date) => {
  const row = await lockUploadSession(tx, sessionId)
  if (row.result) throw new SessionCompleted(row.result as unknown as SessionResult)
  if (row.expiresAt <= now) throw folderSyncError('UPLOAD_EXPIRED', 'The upload session is gone; begin again.')
  return row
}

const markCompleted = async (tx: Prisma.TransactionClient, sessionId: string, result: SessionResult, now: Date) => {
  await tx.executorFolderSyncUpload.update({
    where: { id: sessionId },
    data: { completedAt: now, result: result as unknown as Prisma.InputJsonValue },
  })
  await retireUploadParts(tx, [sessionId], now)
}

/** `POST …/sync/uploads/:uploadId/complete`. */
export const completeFolderSyncUpload = async (
  prisma: PrismaClient,
  deps: FolderSyncUploadDeps,
  pathUploadId: string,
  body: FolderSyncUploadCompleteRequest,
  now = new Date(),
): Promise<FolderSyncPageResponse> => {
  if (pathUploadId !== body.uploadId) throw folderSyncError('ENVELOPE_INVALID', 'The body names another upload.')
  const admission = await admitFolderSyncRequest(prisma, deps, { ...body, payload: signedPayloadOf(body) }, now)
  const session = await prisma.executorFolderSyncUpload.findFirst({
    where: { id: body.uploadId, executorId: admission.executor.id },
  })
  if (!session) throw folderSyncError('UPLOAD_EXPIRED', 'The upload session is gone; begin again.')
  if (session.result) return session.result as unknown as SessionResult
  const intent = intentOf(session)
  const receiptKey = intent.kind === 'new_version' && intent.operationKey ? {
    executorId: admission.executor.id, operationKey: intent.operationKey,
    digest: sha({ intent, digest: session.digest, byteLength: Number(session.byteLength) }),
  } : null
  if (receiptKey) {
    const replay = await readFolderSyncReceipt(prisma, receiptKey)
    if (replay && 'response' in replay) return replay.response as SessionResult
  }
  if (session.expiresAt <= now) throw folderSyncError('UPLOAD_EXPIRED', 'The upload session is gone; begin again.')
  if (session.partsReceived.length !== session.partCount) {
    throw folderSyncError('UPLOAD_INVALID', 'Not every part has arrived.')
  }
  try {
    const result = await deps.withActorContext(admission.actorContext, () =>
      completeSession(prisma, deps, admission, session, intent, receiptKey, now))
    await freeParts(prisma, deps, session)
    return result
  } catch (error) {
    if (error instanceof SessionCompleted) return error.result
    if (error instanceof FolderSyncReceiptRaced && receiptKey) {
      const stored = await readFolderSyncReceipt(prisma, receiptKey)
      if (stored && 'response' in stored) return stored.response as SessionResult
    }
    if (receiptKey && intent.kind === 'new_version') {
      if (error instanceof KnowledgePageRevisionConflictError) {
        return folderSyncConflict(prisma, deps, admission, intent.pageId,
          await revisionChangeReason(prisma, intent.pageId, intent.baseRevision))
      }
      if (error instanceof HeadMoved) return folderSyncConflict(prisma, deps, admission, intent.pageId, 'head_changed')
      if (error instanceof BaseUnknown) return folderSyncConflict(prisma, deps, admission, intent.pageId, 'base_unknown')
    }
    if (error instanceof PageGone) throw folderSyncError('NOT_FOUND', 'The page is not in this mirror.')
    if (error instanceof QuotaExceededError) throw folderSyncError('QUOTA_EXCEEDED', 'The storage for these documents is full.')
    if (error instanceof FileTooLargeError) throw folderSyncError('TOO_LARGE', 'The file is larger than Nessie accepts.')
    if (error instanceof MultipartDigestMismatchError) {
      throw folderSyncError('UPLOAD_INVALID', 'The assembled file does not match its digest.')
    }
    if (error instanceof MultipartPartMissingError) throw folderSyncError('UPLOAD_EXPIRED', 'A part is gone; begin again.')
    throw error
  }
}

const completeSession = async (
  prisma: PrismaClient,
  deps: FolderSyncUploadDeps,
  admission: FolderSyncAdmission,
  session: ExecutorFolderSyncUpload,
  intent: FolderSyncUploadIntent,
  receiptKey: { executorId: string; operationKey: string; digest: string } | null,
  now: Date,
): Promise<SessionResult> => {
  const organizationId = admission.executor.organizationId
  const owner = admission.sync.ownerUserId
  const describe = async (tx: Prisma.TransactionClient, pageId: string, outcome: FolderSyncWriteOutcome) => {
    const page = await readMirroredPage(tx, deps, admission, await loadMirrored(tx, admission), pageId, 'file')
    if (!page) throw new PageGone()
    return { outcome, page: page.described }
  }
  const leaseUntil = new Date(Date.now() + FOLDER_SYNC_COMPLETION_LEASE_MS)
  const parts = await writeTransaction(prisma, async tx => {
    const current = await lockOpenSession(tx, session.id, now)
    const snapshot = await readSelectedMultipartParts(tx, session)
    if (current.expiresAt < leaseUntil) {
      await tx.executorFolderSyncUpload.update({ where: { id: session.id }, data: { expiresAt: leaseUntil } })
    }
    await tx.$executeRaw`
      UPDATE executor_folder_sync_part_attempts SET cleanup_at = GREATEST(cleanup_at, ${leaseUntil})
      WHERE upload_id = ${session.id}::uuid AND state = 'selected'`
    return snapshot
  })
  const settle = async (run: (tx: Prisma.TransactionClient) => Promise<SessionResult>): Promise<SessionResult> => {
    const result = await writeTransaction(prisma, async tx => {
      const currentTime = new Date()
      await lockOpenSession(tx, session.id, currentTime)
      const selected = await readSelectedPartKeys(tx, session.id)
      const keys = new Map(selected.map(part => [part.partNumber, part.uploadKey]))
      const changed = parts.partUploadKeys.flatMap((key, i) => keys.get(i + 1) === key ? [] : [i + 1])
      if (changed.length > 0) {
        await resetSelectedParts(tx, session.id, changed, currentTime)
        return null
      }
      if (leaseUntil <= currentTime) return null
      return run(tx)
    })
    // Return the replan error after committing the reset, so begin exposes the missing ordinals.
    if (!result) throw folderSyncError('UPLOAD_INVALID', 'The upload parts changed during completion; try again.')
    return result
  }
  // No-op writes must prove the parts match the signed whole-file digest.
  if (intent.kind === 'new_version') {
    const target = await requireMirroredPage(prisma, deps, admission, intent.pageId)
    const head = target.described.head
    const base = intent.baseVersionId ? await readVersion(prisma, intent.pageId, intent.baseVersionId) : null
    if (intent.baseVersionId && !base) throw new BaseUnknown()
    let outcome: FolderSyncWriteOutcome | null = null
    if (head?.contentHash === session.digest) outcome = 'already_current'
    else if (base && head) {
      const originalHash = await readObservedSyncDigest(prisma, target.page.record, intent.baseRevision, base,
        'file', async () => (await renderVersion(prisma, deps, target.page.record, base)).contentHash)
      if (originalHash === session.digest) outcome = 'remote_only'
    }
    if (outcome) {
      const settled = outcome
      await deps.fileService.verifyMultipartDigest(parts)
      return settle(async tx => {
        await claimFolderSyncReceiptInTransaction(tx, receiptKey!)
        await lockNativePage(tx, organizationId, intent.pageId, 'update')
        const current = await tx.knowledgePage.findUnique({
          where: { id: intent.pageId }, select: { revision: true, deletedAt: true },
        })
        if (!current || current.deletedAt || current.revision !== target.page.record.revision) throw new HeadMoved()
        const result = await describe(tx, intent.pageId, settled)
        await settleFolderSyncReceiptInTransaction(tx, { ...receiptKey!, result: { response: result } })
        await markCompleted(tx, session.id, result, now)
        return result
      })
    }
    if (target.page.record.revision !== intent.baseRevision) {
      throw new KnowledgePageRevisionConflictError(target.page.record.revision)
    }
  }
  const scope = await admitIntent(prisma, deps, admission, intent)
  let stagedAttachmentId: string | null = null
  const free = async () => {
    if (!stagedAttachmentId) return
    try {
      await deps.fileService.delete(stagedAttachmentId, organizationId,
        folderSyncAttribution(admission), undefined, { onlyUnreferenced: true })
    } catch {
      // The candidate also has a deadline if this process cannot bring the sweep forward.
      await prisma.executorFolderSyncStagedFile.updateMany({
        where: { attachmentId: stagedAttachmentId }, data: { dueAt: new Date() },
      }).catch(() => undefined)
    }
  }
  // A page key another session already used answers its page, which holds
  // that session's bytes: this session's copy is linked to nothing.
  let replayed = false
  let releasedAttachmentId: string | null = null
  try {
    const stored = await deps.fileService.completeMultipartStore({
      ...parts, attribution: folderSyncAttribution(admission), uploaderId: owner,
      filename: session.filename, mime: session.mime, scope,
      onStored: async (tx, attachment) => {
        await tx.executorFolderSyncStagedFile.create({ data: {
          attachmentId: attachment.id, ownerUserId: owner, teamId: admission.sync.teamId, dueAt: leaseUntil,
        } })
      },
    })
    const attachmentId = stagedAttachmentId = stored.attachment.id
    const projection = await markdownProjectionForAttachment(
      prisma, deps.knowledgeOptions, organizationId, attachmentId,
    )
    const answered = await settle(async tx => {
      // Keep the stored digest so later snapshots describe the file without rereading it.
      await tx.attachment.update({ where: { id: attachmentId }, data: { storedSha256: stored.storedDigest } })
      let result: SessionResult
      if (intent.kind === 'new_version') {
        await claimFolderSyncReceiptInTransaction(tx, receiptKey!)
        await lockNativePage(tx, organizationId, intent.pageId, 'update')
        const row = await tx.knowledgePage.findFirst({
          where: { id: intent.pageId, organizationId, deletedAt: null }, select: { status: true, revision: true },
        })
        if (!row || row.status === 'archived') throw new PageGone()
        if (row.revision !== intent.baseRevision) throw new KnowledgePageRevisionConflictError(row.revision)
        const added = await addFileVersionInTransaction(tx, deps.knowledgeOptions, {
          organizationId, pageId: intent.pageId, attachmentId, changeComment: intent.changeComment,
          authorType: 'user', authorId: owner, actorExecutorId: admission.executor.id,
        }, projection)
        if (!added) throw new PageGone()
        releasedAttachmentId = added.releasedAttachmentId
        result = await describe(tx, intent.pageId, 'written')
        await settleFolderSyncReceiptInTransaction(tx, { ...receiptKey!, result: { response: result } })
      } else {
        const receiptBody: Partial<typeof intent> = { ...intent }
        delete receiptBody.kind
        const created = await deps.createPageWithReceipt(tx, admission.actorContext, intent.pageKey,
          { operation: 'upload_complete', ...receiptBody, digest: session.digest }, {
            organizationId, projectId: scope.projectId, spaceId: intent.spaceId, parentPageId: intent.parentPageId,
            kind: 'file', title: intent.title, attachmentId, authorType: 'user', authorId: owner, createdBy: owner,
            actorExecutorId: admission.executor.id,
          }, async () => undefined, projection)
        if (created.kind === 'conflict') throw folderSyncError('OPERATION_MISMATCH', 'This page key names another request.')
        if (!created.receipt.pageId) throw new PageGone()
        replayed = created.kind === 'replayed'
        result = await describe(tx, created.receipt.pageId, 'created')
      }
      if (!replayed) await tx.executorFolderSyncStagedFile.delete({ where: { attachmentId } })
      await markCompleted(tx, session.id, result, now)
      return result
    })
    if (replayed) await free()
    if (releasedAttachmentId) {
      await deps.fileService.delete(releasedAttachmentId, organizationId, folderSyncAttribution(admission), undefined,
        { onlyUnreferenced: true }).catch(() => undefined)
    }
    return answered
  } catch (error) {
    // Refused after the bytes were stored: free them (and their accounting) again.
    await free()
    throw error
  }
}
