import { createHash, randomUUID } from 'node:crypto'

import type { Prisma, PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE, countRateLimitHit, rateLimitKeyHash } from '@nessie/db'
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
import { readVersion, renderVersion } from './folder-sync-projection.js'
import {
  claimFolderSyncReceiptInTransaction,
  folderSyncConflict,
  FolderSyncReceiptRaced,
  loadMirrored,
  readFolderSyncReceipt,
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
 * Completion streams the parts through `FileService` (`completeMultipartStore`
 * → `store`): quota-gated, accounted to the owner, image metadata stripped,
 * the whole-file digest checked before any row is written. Then, as the API's
 * own uploads do (`storeFileWithRollback`), one transaction locks the session
 * row `FOR UPDATE`, claims the operation receipt of a new version, re-checks
 * the page's revision under `lockNativePage`, adds the version or creates the
 * page, and marks the session complete with its answer; a refusal there frees
 * the stored bytes again. Bytes equal to the head (`already_current`) or to
 * the base while the head moved on (`remote_only`) store nothing.
 *
 * A completed session keeps its row and answer for 7 days, so a complete
 * retried after its parts were freed answers the same page. Before streaming,
 * a complete extends the session's lease, so the expiry sweep never frees parts
 * a completion is reading.
 */

export type FolderSyncUploadDeps = FolderSyncWriteDeps & {
  fileService: FileService
  /** `FileService`'s upload ceiling. */
  maxUploadBytes: number
}

export const FOLDER_SYNC_COMPLETION_LEASE_MS = 60 * 60 * 1000

type SessionResult = FolderSyncPageResponse

type FolderSyncUploadSession = {
  id: string
  executorId: string
  organizationId: string
  sessionKey: string
  intent: unknown
  filename: string
  mime: string
  byteLength: bigint
  digest: string
  partSize: number
  partCount: number
  partsReceived: number[]
  partDigests: Record<string, string>
  storageUploadId: string | null
  storageKey: string | null
  expiresAt: Date
  completedAt: Date | null
  result: SessionResult | null
}

const parseUploadSession = (row: {
  scopeId: string
  operationKey: string
  organizationId: string | null
  inputHash: string | null
  status: string | null
  expiresAt: Date | null
  payload: unknown
}): FolderSyncUploadSession => {
  const p = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
    ? row.payload as Record<string, unknown>
    : {}
  const rawParts = Array.isArray(p.partsReceived) ? p.partsReceived : []
  const partsReceived = rawParts
    .map((v) => Number(v))
    .filter((v) => Number.isInteger(v))
  const partDigests = p.partDigests && typeof p.partDigests === 'object' && !Array.isArray(p.partDigests)
    ? p.partDigests as Record<string, string>
    : {}
  return {
    id: typeof p.id === 'string' ? p.id : row.operationKey,
    executorId: row.scopeId,
    organizationId: row.organizationId ?? '',
    sessionKey: row.operationKey,
    intent: p.intent ?? null,
    filename: typeof p.filename === 'string' ? p.filename : '',
    mime: typeof p.mime === 'string' ? p.mime : '',
    byteLength: BigInt(typeof p.byteLength === 'string' || typeof p.byteLength === 'number' ? p.byteLength : 0),
    digest: row.inputHash ?? '',
    partSize: typeof p.partSize === 'number' ? p.partSize : FOLDER_SYNC_PART_BYTES,
    partCount: typeof p.partCount === 'number' ? p.partCount : 0,
    partsReceived,
    partDigests,
    storageUploadId: typeof p.storageUploadId === 'string' ? p.storageUploadId : null,
    storageKey: typeof p.storageKey === 'string' ? p.storageKey : null,
    expiresAt: row.expiresAt ?? new Date(0),
    completedAt: typeof p.completedAt === 'string' ? new Date(p.completedAt) : null,
    result: p.result ? p.result as SessionResult : null,
  }
}

const findUploadSessionById = async (
  prisma: PrismaClient,
  uploadId: string,
  executorId: string,
): Promise<FolderSyncUploadSession | null> => {
  const rows = await prisma.$queryRaw<Array<{
    scopeId: string
    operationKey: string
    organizationId: string | null
    inputHash: string | null
    status: string | null
    expiresAt: Date | null
    payload: unknown
  }>>`
    SELECT scope_id AS "scopeId", operation_key AS "operationKey", organization_id::text AS "organizationId",
      input_hash AS "inputHash", status, expires_at AS "expiresAt", payload
    FROM operation_receipts
    WHERE scope_kind = ${OPERATION_RECEIPT_SCOPE.EXECUTOR_FOLDER_SYNC_UPLOAD}
      AND scope_id = ${executorId}
      AND payload->>'id' = ${uploadId}
    LIMIT 1`
  return rows[0] ? parseUploadSession(rows[0]) : null
}

const sha = (value: unknown): string =>
  `sha256:${createHash('sha256').update(canonicalExecutorJson(value)).digest('hex')}`

const sessionShape = (body: FolderSyncUploadBeginRequest) => ({
  intent: body.intent, filename: body.filename, mime: body.mime, byteLength: body.byteLength, digest: body.digest,
})

const beginResponse = (session: FolderSyncUploadSession): FolderSyncUploadBeginResponse => ({
  uploadId: session.id,
  partCount: session.partCount,
  partsReceived: [...session.partsReceived].sort((a, b) => a - b),
  expiresAt: session.expiresAt.toISOString(),
})

const intentOf = (session: FolderSyncUploadSession): FolderSyncUploadIntent =>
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
  const receiptKey = {
    scopeKind: OPERATION_RECEIPT_SCOPE.EXECUTOR_FOLDER_SYNC_UPLOAD,
    scopeId: admission.executor.id,
    operationKey: body.sessionKey,
  }
  const existingRow = await prisma.operationReceipt.findUnique({
    where: { scopeKind_scopeId_operationKey: receiptKey },
  })
  if (existingRow) {
    const existing = parseUploadSession(existingRow)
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
  await prisma.operationReceipt.createMany({
    data: [{
      ...receiptKey,
      organizationId: admission.executor.organizationId,
      inputHash: body.digest,
      status: 'active',
      expiresAt: new Date(now.getTime() + FOLDER_SYNC_UPLOAD_SESSION_MS),
      payload: {
        id: randomUUID(),
        intent: body.intent,
        filename: body.filename,
        mime: body.mime,
        byteLength: BigInt(body.byteLength).toString(),
        partSize: FOLDER_SYNC_PART_BYTES,
        partCount: body.partCount,
        partsReceived: [],
        partDigests: {},
        storageUploadId: null,
        storageKey: uploadKey,
        completedAt: null,
        result: null,
      } as unknown as Prisma.InputJsonValue,
    }],
    skipDuplicates: true,
  })
  return beginResponse(parseUploadSession(
    await prisma.operationReceipt.findUniqueOrThrow({ where: { scopeKind_scopeId_operationKey: receiptKey } }),
  ))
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
  const session = await findUploadSessionById(prisma, input.uploadId, admission.executor.id)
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
  await deps.fileService.appendPart({
    organizationId: admission.executor.organizationId, uploadKey: session.storageKey,
    partNumber: input.partNumber, bytes: input.bytes,
  })
  const [updated] = await prisma.$queryRaw<Array<{ partsReceived: unknown }>>`
    UPDATE operation_receipts
    SET payload = jsonb_set(
          jsonb_set(
            payload,
            '{partsReceived}',
            (SELECT COALESCE(jsonb_agg(DISTINCT part ORDER BY part), '[]'::jsonb)
             FROM (
               SELECT (jsonb_array_elements_text(COALESCE(payload->'partsReceived', '[]'::jsonb)))::integer AS part
               UNION
               SELECT ${input.partNumber}::integer AS part
             ) parts)
          ),
          '{partDigests}',
          COALESCE(payload->'partDigests', '{}'::jsonb) || jsonb_build_object(${String(input.partNumber)}::text, ${envelope.digest}::text)
        ),
        updated_at = now()
    WHERE scope_kind = ${OPERATION_RECEIPT_SCOPE.EXECUTOR_FOLDER_SYNC_UPLOAD}
      AND scope_id = ${session.executorId}
      AND operation_key = ${session.sessionKey}
      AND status = 'active'
    RETURNING payload->'partsReceived' AS "partsReceived"`
  const partsReceived = Array.isArray(updated?.partsReceived)
    ? updated.partsReceived.map((v) => Number(v)).filter((v) => Number.isInteger(v))
    : [...session.partsReceived]
  return { partsReceived }
}

class SessionCompleted extends Error {
  constructor(readonly result: SessionResult) { super('completed') }
}
class HeadMoved extends Error {}
class PageGone extends Error {}
class BaseUnknown extends Error {}

const freeParts = (deps: FolderSyncUploadDeps, session: FolderSyncUploadSession): Promise<void> =>
  session.storageKey
    ? deps.fileService.abortMultipartStore({
      organizationId: session.organizationId, uploadKey: session.storageKey, partCount: session.partCount,
    }).catch(() => undefined)
    : Promise.resolve()

/** Lock the session; a complete that already finished answers its stored result. */
const lockOpenSession = async (
  tx: Prisma.TransactionClient,
  session: Pick<FolderSyncUploadSession, 'executorId' | 'sessionKey'>,
): Promise<void> => {
  const [row] = await tx.$queryRaw<Array<{ result: SessionResult | null }>>`
    SELECT CASE WHEN payload->'result' = 'null'::jsonb THEN NULL ELSE payload->'result' END AS result
    FROM operation_receipts
    WHERE scope_kind = ${OPERATION_RECEIPT_SCOPE.EXECUTOR_FOLDER_SYNC_UPLOAD}
      AND scope_id = ${session.executorId}
      AND operation_key = ${session.sessionKey}
    FOR UPDATE`
  if (!row) throw folderSyncError('UPLOAD_EXPIRED', 'The upload session is gone; begin again.')
  if (row.result) throw new SessionCompleted(row.result)
}

const markCompleted = (
  tx: Prisma.TransactionClient,
  session: Pick<FolderSyncUploadSession, 'executorId' | 'sessionKey'>,
  result: SessionResult,
  now: Date,
) =>
  tx.$executeRaw`
    UPDATE operation_receipts
    SET status = 'completed',
        payload = jsonb_set(
          jsonb_set(payload, '{completedAt}', to_jsonb(${now.toISOString()}::text)),
          '{result}',
          ${JSON.stringify(result)}::jsonb
        ),
        updated_at = now()
    WHERE scope_kind = ${OPERATION_RECEIPT_SCOPE.EXECUTOR_FOLDER_SYNC_UPLOAD}
      AND scope_id = ${session.executorId}
      AND operation_key = ${session.sessionKey}`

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
  const session = await findUploadSessionById(prisma, body.uploadId, admission.executor.id)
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
    await freeParts(deps, session)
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
  session: FolderSyncUploadSession,
  intent: FolderSyncUploadIntent,
  receiptKey: { executorId: string; operationKey: string; digest: string } | null,
  now: Date,
): Promise<SessionResult> => {
  const organizationId = admission.executor.organizationId
  const owner = admission.sync.ownerUserId
  const describe = async (tx: Prisma.TransactionClient, pageId: string, outcome: FolderSyncWriteOutcome) => {
    const page = await readMirroredPage(tx, deps, admission, await loadMirrored(tx, admission), pageId)
    if (!page) throw new PageGone()
    return { outcome, page: page.described }
  }
  // Bytes the page already holds store nothing: decided by hash, before streaming.
  if (intent.kind === 'new_version') {
    const target = await requireMirroredPage(prisma, deps, admission, intent.pageId)
    const head = target.described.head
    const base = intent.baseVersionId ? await readVersion(prisma, intent.pageId, intent.baseVersionId) : null
    if (intent.baseVersionId && !base) throw new BaseUnknown()
    let outcome: FolderSyncWriteOutcome | null = null
    if (head?.contentHash === session.digest) outcome = 'already_current'
    else if (base && head && head.versionId !== base.id
      && (await renderVersion(prisma, deps, target.page.record, base)).contentHash === session.digest) outcome = 'remote_only'
    if (outcome) {
      const settled = outcome
      return writeTransaction(prisma, async (tx) => {
        await lockOpenSession(tx, session)
        await claimFolderSyncReceiptInTransaction(tx, receiptKey!)
        await lockNativePage(tx, organizationId, intent.pageId, 'update')
        const latest = await tx.knowledgePageVersion.findFirst({
          where: { pageId: intent.pageId }, orderBy: { versionNumber: 'desc' }, select: { id: true },
        })
        if ((latest?.id ?? null) !== (head?.versionId ?? null)) throw new HeadMoved()
        const result = await describe(tx, intent.pageId, settled)
        await settleFolderSyncReceiptInTransaction(tx, { ...receiptKey!, result: { response: result } })
        await markCompleted(tx, session, result, now)
        return result
      })
    }
    if (target.page.record.revision !== intent.baseRevision) {
      throw new KnowledgePageRevisionConflictError(target.page.record.revision)
    }
  }
  // Lease the session, so the expiry sweep leaves its parts alone while they stream.
  const leased = await prisma.operationReceipt.updateMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.EXECUTOR_FOLDER_SYNC_UPLOAD,
      scopeId: session.executorId,
      operationKey: session.sessionKey,
      status: 'active',
      expiresAt: { gt: now },
    },
    data: {
      expiresAt: new Date(Math.max(session.expiresAt.getTime(), now.getTime() + FOLDER_SYNC_COMPLETION_LEASE_MS)),
    },
  })
  if (leased.count === 0) throw folderSyncError('UPLOAD_EXPIRED', 'The upload session is gone; begin again.')
  const scope = await admitIntent(prisma, deps, admission, intent)
  const stored = await deps.fileService.completeMultipartStore({
    attribution: folderSyncAttribution(admission), organizationId, uploaderId: owner,
    filename: session.filename, mime: session.mime, scope,
    uploadKey: session.storageKey!, partCount: session.partCount, expectedDigest: session.digest,
  })
  const attachmentId = stored.attachment.id
  const free = () => deps.fileService.delete(attachmentId, organizationId, folderSyncAttribution(admission), undefined,
    { onlyUnreferenced: true }).catch(() => undefined)
  // A page key another session already used answers its page, which holds
  // that session's bytes: this session's copy is linked to nothing.
  let replayed = false
  try {
    // The store hashed the bytes as it wrote them: keep that digest, so the
    // answer below and every later snapshot describe the file without reading it.
    await prisma.attachment.update({ where: { id: attachmentId }, data: { storedSha256: stored.storedDigest } })
    const projection = await markdownProjectionForAttachment(
      prisma, deps.knowledgeOptions, organizationId, attachmentId,
    )
    const answered = await writeTransaction(prisma, async (tx) => {
      await lockOpenSession(tx, session)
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
          }, async () => undefined)
        if (created.kind === 'conflict') throw folderSyncError('OPERATION_MISMATCH', 'This page key names another request.')
        if (!created.receipt.pageId) throw new PageGone()
        replayed = created.kind === 'replayed'
        result = await describe(tx, created.receipt.pageId, 'created')
      }
      await markCompleted(tx, session, result, now)
      return result
    })
    if (replayed) await free()
    return answered
  } catch (error) {
    // Refused after the bytes were stored: free them (and their accounting) again.
    await free()
    throw error
  }
}
