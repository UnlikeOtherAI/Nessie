import { randomUUID } from 'node:crypto'
import { prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { originalVoiceIdentity } from './voice-session-access.js'
import { requireVoiceThreadWriteAccess } from './voice-record-access.js'
import { claimTranscript, TranscriptJob } from './voice-transcript-claim.js'
import { saveSnapshot, type TranscriptBatchDeps, type TranscriptBatchLog } from './voice-transcript-batches.js'

export type VoiceRecoveryDeps = TranscriptBatchDeps & { humanAuthority: HumanAuthorityAdmission }

/** The leased job is stored on the session in the same commit as the accepted
 * batch. Competing replicas must reclaim that exact generation before writing.
 * No client, provider credential or stored bearer token is needed to retry. */
export const sweepVoiceTranscripts = async (deps: VoiceRecoveryDeps, log: TranscriptBatchLog) => {
  const rows = await deps.prisma.voiceSession.findMany({
    where: { transcriptComplete: false, transcriptClaim: { path: ['expires'], lte: Date.now() } },
    orderBy: { updatedAt: 'asc' }, take: 12,
  })
  for (const session of rows) {
    const job = TranscriptJob.safeParse(session.transcriptClaim).data
    if (!job?.teamId || job.published) continue
    try {
      const actor = AuthorizedActionContextSchema.parse({
        actor: { actorType: 'user', actorId: session.userId, roles: [] },
        tenant: { organizationId: session.organizationId, teamId: job.teamId, channelId: session.channelId },
        actionContext: { requestId: randomUUID(), threadId: session.threadId,
          ...(session.uoaSubject ? { uoaIdentity: originalVoiceIdentity(session) } : {}) },
      })
      const auth = await prepareActorHumanAuthority(deps.humanAuthority, actor, { fresh: true })
      if (auth.decision.status !== 'allowed' || !auth.actorContext) throw new Error('Voice caller unavailable')
      const actorContext = auth.actorContext
      await requireVoiceThreadWriteAccess(deps.prisma, actorContext, session, 'assistant')
      const snapshot = await claimTranscript(deps.prisma, session.id, job.teamId, undefined, job.id)
      if (snapshot.claim) await saveSnapshot(deps, snapshot, { actorContext, log })
    } catch (err) {
      // Rotate a blocked job so it cannot starve the rest of the sweep.
      await deps.prisma.voiceSession.updateMany({
        where: { id: session.id, transcriptClaim: { path: ['id'], equals: job.id } },
        data: { transcriptClaim: { ...job, expires: Date.now() + 120_000 } },
      })
      log.warn({ err, sessionId: session.id }, 'Voice transcript recovery deferred')
    }
  }
}
