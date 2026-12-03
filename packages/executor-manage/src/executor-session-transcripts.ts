import { Prisma, type ExecutorHostSession, type PrismaClient } from '@prisma/client'
import { captureSavedActorAuthority, type EncryptionKeyRingInput } from '@nessie/runtime'
import {
  EXECUTOR_TRANSCRIPT_PAGE_SIZE, EXISTING_CODING_SESSION_OWNER_KEY, ExecutorTranscriptEventSchema,
  type AuthorizedActionContext, type ExecutorTranscriptPage, type ExecutorTranscriptUpload,
} from '@nessie/schemas'
import { decryptExecutorCommandJson, encryptExecutorCommandJson } from './executor-command-codec.js'
import { requireHostSession, sessionNotFound, type HostSessionId } from './executor-session-access.js'
import { executorSessionPairingSource } from './executor-session-pairing-source.js'

const RETENTION_MS = 30 * 24 * 60 * 60_000
type Client = Prisma.TransactionClient

export const requireTranscriptViewer = async (tx: Client, actor: AuthorizedActionContext) => {
  const { organizationId, teamId } = actor.tenant
  if (!teamId || actor.actor.actorType !== 'user') throw sessionNotFound()
  const proof = await captureSavedActorAuthority(tx, { organizationId, teamId, userId: actor.actor.actorId }, actor)
  if (proof.decision.status !== 'allowed' || !proof.origin) throw sessionNotFound()
}

const belongsToPairing = async (tx: Client, row: ExecutorHostSession, upload: ExecutorTranscriptUpload,
  source: Awaited<ReturnType<typeof executorSessionPairingSource>>,
) => {
  if (!source || row.ownerKey !== upload.ownerKey || row.ownerKey === EXISTING_CODING_SESSION_OWNER_KEY
    || (row.agent !== 'claude' && row.agent !== 'codex') || row.importGrantId
    || await tx.executorT3SessionSource.findFirst({ where: { executorId: row.executorId, sessionId: row.sessionId },
      select: { sessionId: true } })) return false
  if (source.kind === 'unbound_local') return upload.evidence === undefined
  const evidence = upload.evidence
  if (!evidence || evidence.executorId !== row.executorId || evidence.sessionId !== row.sessionId
    || evidence.ownerKey !== row.ownerKey
    || evidence.originalOwnerGeneration !== source.originalOwnerGeneration) return false
  const admission = await tx.executorPrivateSessionAdmission.findUnique({
    where: { executorId_sessionId: { executorId: row.executorId, sessionId: row.sessionId } },
  })
  return admission?.generationId === evidence.originalOwnerGeneration && admission.ownerKey === evidence.ownerKey
    && admission.commandId === evidence.startCommandId && admission.evidenceDigest === evidence.evidenceDigest
}

/** Called while the signed daemon exchange holds the executor connection lock. */
export const appendExecutorSessionTranscripts = async (
  tx: Client, encryption: EncryptionKeyRingInput, executorId: string,
  uploads: readonly ExecutorTranscriptUpload[], observedAt: Date, now: Date,
) => {
  const acks: { sessionId: string; cursor: number }[] = []
  const changes = new Map<string, { row: ExecutorHostSession; cursor: number; summaryChanged: boolean }>()
  if (!uploads.length) return { acks, changes }
  const source = await executorSessionPairingSource(tx, executorId)
  for (const upload of uploads) {
    const id = { executorId, sessionId: upload.sessionId }
    const row = await tx.executorHostSession.findUnique({ where: { executorId_sessionId: id } })
    if (!row || !await belongsToPairing(tx, row, upload, source)) continue
    const fresh = upload.events.filter(event => event.seq > row.transcriptCursor)
    // Retry may overlap the committed prefix. A gap never changes the acknowledged cursor.
    if (fresh.some((event, index) => event.seq !== row.transcriptCursor + index + 1)) {
      acks.push({ sessionId: upload.sessionId, cursor: row.transcriptCursor })
      continue
    }
    const freshControls = !row.transcriptPublishedAt || row.transcriptPublishedAt < observedAt
    if (freshControls) {
      const { capturedAt: _, ...controls } = upload.controls
      await tx.executorHostSession.update({ where: { executorId_sessionId: id }, data: {
        transcriptPublishedAt: observedAt, transcriptSummary: upload.summary,
        requestedUntil: new Date(0), viewOrigin: Prisma.DbNull, viewAuthority: Prisma.DbNull,
        screenCiphertext: null, capturedAt: now,
        conversationCiphertext: encryptExecutorCommandJson(encryption,
          { ...controls, capturedAt: now.toISOString(), messages: [], truncated: false }),
      } })
    }
    const cursor = fresh.at(-1)?.seq ?? row.transcriptCursor
    if (fresh.length) {
      const expiresAt = new Date(now.getTime() + RETENTION_MS)
      await tx.executorHostSessionEvent.createMany({ data: fresh.map(event => ({
        ...id, seq: event.seq, ciphertext: encryptExecutorCommandJson(encryption, { ...id, event }), expiresAt,
      })) })
      await tx.executorHostSession.update({ where: { executorId_sessionId: id }, data: { transcriptCursor: cursor } })
    }
    const prior = row.transcriptSummary as typeof upload.summary | null
    const summaryChanged = freshControls && (!prior || prior.branch !== upload.summary.branch
      || prior.pullRequest !== upload.summary.pullRequest || prior.model !== upload.summary.model
      || prior.workingSince !== upload.summary.workingSince)
    acks.push({ sessionId: upload.sessionId, cursor })
    if (fresh.length || summaryChanged) changes.set(upload.sessionId, { row, cursor, summaryChanged })
  }
  return { acks, changes }
}

export const readExecutorSessionTranscript = async (
  db: PrismaClient, encryption: EncryptionKeyRingInput, actor: AuthorizedActionContext,
  input: HostSessionId, after: number, now = new Date(),
): Promise<ExecutorTranscriptPage> => db.$transaction(async tx => {
  const { row } = await requireHostSession(tx, actor, input)
  if (!row.transcriptPublishedAt) throw sessionNotFound()
  await requireTranscriptViewer(tx, actor)
  const where = { ...input, expiresAt: { gt: now }, seq: { lte: row.transcriptCursor } }
  const first = await tx.executorHostSessionEvent.findFirst({ where, orderBy: { seq: 'asc' }, select: { seq: true } })
  // 'oldest' is the greatest expired sequence. It remains valid for a fully expired log.
  const oldest = first ? first.seq - 1 : row.transcriptCursor
  const start = Math.max(oldest, after <= row.transcriptCursor ? after : oldest)
  const events = await tx.executorHostSessionEvent.findMany({
    where: { ...where, seq: { gt: start, lte: row.transcriptCursor } },
    orderBy: { seq: 'asc' }, take: EXECUTOR_TRANSCRIPT_PAGE_SIZE + 1,
  })
  const more = events.length > EXECUTOR_TRANSCRIPT_PAGE_SIZE
  const page = events.slice(0, EXECUTOR_TRANSCRIPT_PAGE_SIZE)
  const cursor = more ? page.at(-1)!.seq : row.transcriptCursor
  return {
    events: page.map(event => {
      const decoded = decryptExecutorCommandJson(encryption, event.ciphertext)
      const payload = ExecutorTranscriptEventSchema.parse(decoded.event)
      if (decoded.executorId !== input.executorId || decoded.sessionId !== input.sessionId
        || payload.seq !== event.seq) {
        throw new Error('Executor transcript record does not match its session')
      }
      return payload
    }),
    cursor, oldest, more,
  }
}, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })

export const pruneExecutorSessionTranscripts = async (db: PrismaClient, now = new Date()) => {
  const cutoff = new Date(now.getTime() - RETENTION_MS)
  await db.$executeRaw`DELETE FROM executor_host_session_events
    WHERE (executor_id, session_id, seq) IN (
      SELECT executor_id, session_id, seq FROM executor_host_session_events
      WHERE expires_at <= ${now} OR EXISTS (
        SELECT 1 FROM executor_private_session_owners
        WHERE executor_id = executor_host_session_events.executor_id AND invalidated_at IS NOT NULL
      ) ORDER BY expires_at LIMIT 5000
    )`
  await db.executorHostSession.updateMany({
    where: { transcriptPublishedAt: { lte: cutoff }, capturedAt: { lte: cutoff } },
    data: { conversationCiphertext: null, screenCiphertext: null, capturedAt: null },
  })
}

export const eraseExecutorSessionTranscripts = async (tx: Client, executorId: string) => {
  await tx.executorHostSessionEvent.deleteMany({ where: { executorId } })
  await tx.executorHostSession.updateMany({ where: { executorId }, data: {
    conversationCiphertext: null, screenCiphertext: null, capturedAt: null, transcriptSummary: Prisma.DbNull,
    requestedUntil: new Date(0), viewOrigin: Prisma.DbNull, viewAuthority: Prisma.DbNull,
  } })
}
