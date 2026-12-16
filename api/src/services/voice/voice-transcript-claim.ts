import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient, type VoiceSession } from '@prisma/client'
import type { VoiceTranscriptFragment } from '@nessie/schemas'
import { z } from 'zod'

const Claim = z.object({
  id: z.string().uuid(), generation: z.number().int(), final: z.boolean(), expires: z.number(),
})
type Batch = { batchNumber: number; lines: VoiceTranscriptFragment[]; final?: boolean }
type Snapshot = {
  session: VoiceSession
  batches: { lines: unknown }[]
  claim: z.infer<typeof Claim> | null
  compact: boolean
}

/** Append-only, numbered batches make their count an exact generation even
 * when a device backfills a gap below lastTranscriptBatch. Never hold a row
 * lock during a model request or attachment upload. */
export const claimTranscript = (db: PrismaClient, sessionId: string, batch?: Batch): Promise<Snapshot> =>
  db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM voice_sessions WHERE id = ${sessionId}::uuid FOR UPDATE`
    const session = await tx.voiceSession.findUniqueOrThrow({ where: { id: sessionId } })
    const skip = { session, batches: [], claim: null, compact: false }
    if (session.transcriptComplete) return skip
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
    const prior = Claim.safeParse(session.transcriptClaim).data
    const live = prior && prior.expires > Date.now()
    const final = batch?.final === true || prior?.final === true
    if (live && prior.generation === batches.length && prior.final === final) return skip
    // A late batch supersedes a disconnect already in flight. Its full record
    // uses the verbatim fallback instead of billing a second model call.
    const claim = !batch || final || prior
      ? { id: randomUUID(), generation: batches.length, final, expires: Date.now() + 120_000 }
      : null
    const updated = await tx.voiceSession.update({ where: { id: sessionId }, data: {
      lastTranscriptBatch: Math.max(session.lastTranscriptBatch, batch?.batchNumber ?? 0),
      transcriptClaim: claim ?? Prisma.DbNull,
    } })
    return { session: updated, batches, claim, compact: !live }
  })

/** Called under the same session lock as admission. An older upload cannot
 * overwrite either a newer incremental transcript or a replacement claim. */
export const ownsTranscript = async (tx: Prisma.TransactionClient, latest: Pick<VoiceSession, 'id' | 'transcriptClaim'>,
  snapshot: Snapshot) => {
  const claim = Claim.safeParse(latest.transcriptClaim).data
  if (snapshot.claim?.id !== claim?.id) return false
  const count = await tx.voiceTranscriptBatch.count({ where: { voiceSessionId: latest.id } })
  return count === (claim?.generation ?? snapshot.batches.length)
}

export type TranscriptSnapshot = Snapshot
