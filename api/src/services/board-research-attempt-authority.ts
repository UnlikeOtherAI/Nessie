import type { LocalInferenceAttempt, Prisma, PrismaClient } from '@prisma/client'
import { BoardResearchInputAuthoritySchema } from '@nessie/schemas'
import { hashJsonValue, type HumanAuthorityAdmission } from '@nessie/runtime'
import { BoardResearchAuthorityError, prepareBoardResearchLocalSource, lockBoardResearchLocalSource,
  consumeBoardResearchLocalSource, boardResearchLocalSourceReferences,
  type PreparedBoardResearchLocalAuthority, type BoardResearchLocalScope } from '@nessie/team-admin'
import { providerInputSourceReceiptsAreAuthorized } from '@nessie/team-admin'

type Db = PrismaClient | Prisma.TransactionClient
const brand = Symbol('board-research-attempt-candidates')
export type PreparedBoardResearchAttempts = { readonly [brand]: true }
type Entry = { source?: PreparedBoardResearchLocalAuthority; scope?: BoardResearchLocalScope
  digest: string; reason?: string }
// eslint-disable-next-line no-restricted-syntax -- Process-owned, freshly consumed admission receipts.
const preparations = new WeakMap<PreparedBoardResearchAttempts, { hostId: string; entries: Map<string, Entry> }>()
type AttemptSummary = Pick<
  LocalInferenceAttempt,
  'id' | 'runId' | 'bindingId' | 'hostId' | 'hostEpoch' | 'runFence' | 'requestDigest' | 'modelDigest'
  | 'organizationId' | 'boardResearchInputAuthority'
>

const ATTEMPT_SELECT = {
  id: true, runId: true, bindingId: true, hostId: true, hostEpoch: true, runFence: true, requestDigest: true,
  modelDigest: true, organizationId: true, boardResearchInputAuthority: true,
} as const

const fingerprint = (attempt: AttemptSummary) => hashJsonValue({ id: attempt.id, runId: attempt.runId,
  bindingId: attempt.bindingId, hostId: attempt.hostId, hostEpoch: attempt.hostEpoch, runFence: attempt.runFence,
  requestDigest: attempt.requestDigest, proof: attempt.boardResearchInputAuthority })

const required = async (db: Db, attempt: AttemptSummary, ticketWorkId?: string | null): Promise<boolean> => {
  if (attempt.boardResearchInputAuthority != null) return true
  const workId = ticketWorkId !== undefined
    ? ticketWorkId
    : (await db.run.findUnique({ where: { id: attempt.runId }, select: { ticketWorkId: true } }))?.ticketWorkId ?? null
  if (!workId) return false
  const work = await db.agentTicketWork.findUnique({ where: { id: workId },
    select: { boardResearchAuthorization: true } })
  return !work || work.boardResearchAuthorization != null
}

/** The exact canonical host backlog window is prepared before any admission/resource/product lock. */
export const prepareBoardResearchAttemptCandidates = async (prisma: PrismaClient, input: {
  hostId: string; requestId?: string; attemptId?: string; humanAuthority?: HumanAuthorityAdmission
}): Promise<PreparedBoardResearchAttempts> => {
  const candidates = await prisma.localInferenceAttempt.findMany({ where: { hostId: input.hostId,
    ...(input.attemptId ? { id: input.attemptId } : { OR: [{ state: { in: ['queued', 'leased'] } },
      ...(input.requestId ? [{ pollRequestId: input.requestId }] : [])] }) },
  orderBy: { createdAt: 'asc' }, take: 101, select: ATTEMPT_SELECT })
  const unprovenRunIds = [...new Set(candidates.filter(attempt => attempt.boardResearchInputAuthority == null)
    .map(attempt => attempt.runId))]
  const runs = unprovenRunIds.length ? await prisma.run.findMany({ where: { id: { in: unprovenRunIds } },
    select: { id: true, ticketWorkId: true } }) : []
  const ticketWorkIds = new Map(runs.map(run => [run.id, run.ticketWorkId]))
  const entries = new Map<string, Entry>()
  for (const attempt of candidates) {
    if (!await required(prisma, attempt, ticketWorkIds.get(attempt.runId) ?? null)) continue
    const entry: Entry = { digest: fingerprint(attempt) }
    entries.set(attempt.id, entry)
    try {
      const proof = BoardResearchInputAuthoritySchema.parse(attempt.boardResearchInputAuthority)
      const run = await prisma.run.findUnique({ where: { id: attempt.runId },
        include: { thread: { include: { channel: true } } } })
      if (!run || !run.thread.channel.projectId || !run.localInferenceBindingRevision
        || proof.requestDigest !== attempt.requestDigest || run.localInferenceHostId !== attempt.hostId
        || run.localInferenceHostEpoch !== attempt.hostEpoch
        || run.localInferenceModelDigest !== attempt.modelDigest) throw new BoardResearchAuthorityError('changed')
      const work = await prisma.agentTicketWork.findUnique({ where: { id: proof.workId },
        select: { boardResearchAuthorization: true } })
      const raw = work?.boardResearchAuthorization as { teamId?: string } | null
      if (!raw?.teamId) throw new BoardResearchAuthorityError('missing')
      const scope: BoardResearchLocalScope = { runId: run.id, agentId: run.agentId, threadId: run.threadId,
        channelId: run.thread.channel.id, organizationId: attempt.organizationId, teamId: raw.teamId,
        projectId: run.thread.channel.projectId, bindingId: attempt.bindingId, executorToken: attempt.runFence,
        bindingRevision: run.localInferenceBindingRevision, hostEpoch: attempt.hostEpoch }
      const source = await prepareBoardResearchLocalSource(prisma, scope, input.humanAuthority)
      if (!source || hashJsonValue(boardResearchLocalSourceReferences(source, scope))
        !== hashJsonValue({ workId: proof.workId, authorizationId: proof.authorizationId })) throw new BoardResearchAuthorityError('changed')
      entry.source = source
      entry.scope = scope
    } catch (error) {
      entry.reason = error instanceof BoardResearchAuthorityError
        ? `board_research_${error.authorityReason}` : 'board_research_input_proof_invalid'
    }
  }
  const value = Object.freeze({ [brand]: true as const })
  preparations.set(value, { hostId: input.hostId, entries })
  return value
}

/** No prepared receipt means no board input bytes. Generic live rules retain their existing admission path. */
export const authorizeBoardResearchAttemptDelivery = async (tx: Prisma.TransactionClient, input: {
  hostId: string; attemptId: string; prepared?: PreparedBoardResearchAttempts
}): Promise<boolean> => {
  const attempt = await tx.localInferenceAttempt.findFirst({
    where: { id: input.attemptId, hostId: input.hostId }, select: ATTEMPT_SELECT,
  })
  if (!attempt) return false
  if (!await required(tx, attempt)) return true
  const held = async (reason: string) => {
    await tx.localInferenceAttempt.updateMany({ where: { id: attempt.id,
      OR: [{ failureReason: null }, { failureReason: { not: reason } }] }, data: { failureReason: reason } })
    return false
  }
  const prepared = input.prepared ? preparations.get(input.prepared) : null
  const entry = prepared?.hostId === input.hostId ? prepared.entries.get(attempt.id) : null
  if (!entry?.source || !entry.scope) return held(entry?.reason ?? 'board_research_preparation_required')
  if (entry.digest !== fingerprint(attempt)) return held('board_research_input_proof_changed')
  try {
    await lockBoardResearchLocalSource(tx, entry.source, entry.scope)
    const reader = await consumeBoardResearchLocalSource(tx, entry.source, entry.scope)
    const proof = BoardResearchInputAuthoritySchema.parse(attempt.boardResearchInputAuthority)
    if (!await providerInputSourceReceiptsAreAuthorized(tx, { proof,
      reader: { organizationId: entry.scope.organizationId,
      teamId: entry.scope.teamId, userId: entry.source.sponsorUserId },
      allowedPrivateAuthorUserIds: [entry.source.sponsorUserId, reader.ownerUserId], goalOwner: null,
      runId: entry.scope.runId, threadId: entry.scope.threadId, channelId: entry.scope.channelId,
      actorContext: reader.actorContext, entitlements: reader.entitlements, pinSourceAudience: true })) return held('board_research_source_changed')
    return true
  } catch (error) {
    return held(error instanceof BoardResearchAuthorityError ? `board_research_${error.authorityReason}` : 'board_research_source_changed')
  }
}
