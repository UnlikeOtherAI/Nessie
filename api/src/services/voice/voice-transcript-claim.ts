import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient, type VoiceSession } from '@prisma/client'
import { readVoiceCallRecord, type VoiceTranscriptFragment } from '@nessie/schemas'
import { z } from 'zod'

export const TranscriptJob = z.object({
  teamId: z.string().uuid().optional(), durationMs: z.number().optional(),
  endedFor: z.literal('credits_exhausted').optional(), attachmentId: z.string().uuid().nullish(),
  published: z.boolean().optional(),
  id: z.string().uuid(), generation: z.number().int(), final: z.boolean(), expires: z.number(),
})
type Batch = { batchNumber: number; lines: VoiceTranscriptFragment[]; final?: boolean
  durationMs?: number; endedFor?: 'credits_exhausted' }
export type Snapshot = {
  session: VoiceSession
  batches: { lines: unknown }[]
  claim: z.infer<typeof TranscriptJob> | null
  compact: boolean
}

/** Older servers marked a disconnect complete. Only an explicitly partial
 * record bound to this numbered session can be replaced by final speech. */
export const legacyDisconnect = async (db: Prisma.TransactionClient, session: VoiceSession) => {
  if (!session.transcriptComplete || !session.transcriptMessageId || !session.lastTranscriptBatch) return null
  const message = await db.message.findFirst({
    where: { id: session.transcriptMessageId, threadId: session.threadId, agentId: session.agentId,
      role: 'assistant', deletedAt: null, metadata: { path: ['voiceCall', 'voiceSessionId'], equals: session.id } },
    select: { metadata: true },
  })
  const record = readVoiceCallRecord(message?.metadata)
  return record?.partial ? record : null
}

/** Append-only, numbered batches make their count an exact generation even
 * when a device backfills a gap below lastTranscriptBatch. Never hold a row
 * lock during a model request or attachment upload. */
export const claimTranscript = (db: PrismaClient, sessionId: string, teamId: string,
  batch?: Batch, expiredId?: string): Promise<Snapshot> =>
  db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM voice_sessions WHERE id = ${sessionId}::uuid FOR UPDATE`
    const session = await tx.voiceSession.findUniqueOrThrow({ where: { id: sessionId } })
    const prior = TranscriptJob.safeParse(session.transcriptClaim).data
    const legacy = await legacyDisconnect(tx, session)
    const skip = { session: legacy ? { ...session, transcriptComplete: false } : session,
      batches: [], claim: null, compact: false }
    if (expiredId && (prior?.id !== expiredId || prior.expires > Date.now())) return skip
    if (session.transcriptComplete && !legacy) {
      // A legacy server may have committed the real final record as well.
      if (expiredId) await tx.voiceSession.update({
        where: { id: sessionId }, data: { transcriptClaim: Prisma.DbNull },
      })
      return skip
    }
    if ((legacy && !batch?.final && !prior?.final) || (!batch && prior?.published)) return skip
    if (batch) await tx.voiceTranscriptBatch.upsert({
      where: { voiceSessionId_batchNumber: { voiceSessionId: sessionId, batchNumber: batch.batchNumber } },
      create: { voiceSessionId: sessionId, batchNumber: batch.batchNumber,
        lines: batch.lines as unknown as Prisma.InputJsonValue },
      update: {},
    })
    const batches = await tx.voiceTranscriptBatch.findMany({
      where: { voiceSessionId: sessionId }, orderBy: { batchNumber: 'asc' }, select: { lines: true },
    })
    if (!batches.length) {
      if (session.status === 'active') await tx.voiceSession.update({
        where: { id: sessionId }, data: { status: 'ended', endedAt: new Date() },
      })
      return skip
    }
    const live = prior && prior.expires > Date.now()
    const final = batch?.final === true || prior?.final === true
    if (live && prior.generation === batches.length && prior.final === final) return skip
    // A late batch supersedes a disconnect already in flight. Its full record
    // uses the verbatim fallback instead of billing a second model call.
    const claim = !batch || final || prior
      ? { id: randomUUID(), generation: batches.length, final, teamId, expires: Date.now() + 120_000,
        durationMs: batch?.durationMs ?? prior?.durationMs,
        endedFor: batch?.endedFor ?? prior?.endedFor,
        attachmentId: legacy?.transcriptAttachmentId ?? prior?.attachmentId ?? null }
      : null
    const updated = await tx.voiceSession.update({ where: { id: sessionId }, data: {
      lastTranscriptBatch: Math.max(session.lastTranscriptBatch, batch?.batchNumber ?? 0),
      transcriptClaim: claim ?? Prisma.DbNull, transcriptComplete: false,
    } })
    return { session: updated, batches, claim, compact: !prior && !legacy }
  })

/** Called under the same session lock as admission. An older upload cannot
 * overwrite either a newer incremental transcript or a replacement claim. */
export const ownsTranscript = async (tx: Prisma.TransactionClient, latest: Pick<VoiceSession, 'id' | 'transcriptClaim'>,
  snapshot: Snapshot) => {
  const claim = TranscriptJob.safeParse(latest.transcriptClaim).data
  if (snapshot.claim?.id !== claim?.id) return false
  const count = await tx.voiceTranscriptBatch.count({ where: { voiceSessionId: latest.id } })
  return count === (claim?.generation ?? snapshot.batches.length)
}

export type TranscriptSnapshot = Snapshot
