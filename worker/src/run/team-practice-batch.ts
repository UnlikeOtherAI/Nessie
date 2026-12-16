import { lockPracticeMemory, recallLedgerDbOf, type ConsolidationConfig } from '@nessie/memory'
import type { RunMemoryConsolidateJobPayload } from '@nessie/schemas'
import { Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { enqueueQueueJob } from '../queue.js'
import { canonicalEntry, practiceDetails, practiceEvidence, practiceFingerprint, practiceKind, practiceVersion,
  type PracticeEntry, type PracticeEvidence, type PracticeKind } from './team-practice-entry.js'
import { practiceSourceDigest } from './team-practice-source.js'

export const PRACTICE_REVIEW_TOPIC = 'memory.practice.review'
const nominationCap = 4
type Binding = { runId: string; agentId: string; teamId: string; requesterId: string }
type Proposal = Binding & { slot: string; kind: PracticeKind; draft: PracticeEntry; evidence: PracticeEvidence }

export const practiceConflict = (error: unknown) => {
  const { code, meta } = error as { code?: string; meta?: { code?: string } } ?? {}
  return code === 'P2034' || ['40001', '40P01'].includes((code === 'P2010' ? meta?.code : code) ?? '')
}

export const retryPracticeTransaction = async <T>(run: () => Promise<T>): Promise<T> => {
  for (let attempt = 1; ; attempt++) {
    try { return await run() } catch (error) {
      if (attempt >= 3 || !practiceConflict(error)) throw error
    }
  }
}

export const practiceBinding = ({ runId, source }: RunMemoryConsolidateJobPayload): Binding =>
  ({ runId, teamId: source.teamId, agentId: source.agentId, requesterId: source.userId })

const unsealed = (payload: RunMemoryConsolidateJobPayload) =>
  ({ ...practiceBinding(payload), decision: 'pending', sourceDigest: null, attempt: 0 })

export const discardUnsealed = (prisma: PrismaClient, payload: RunMemoryConsolidateJobPayload) =>
  prisma.$transaction(async tx => {
    await lockPracticeMemory(recallLedgerDbOf(tx), payload.source.teamId)
    await tx.memoryConsolidationProgress.updateMany({ where: {
      runId: payload.runId, teamId: payload.source.teamId, stage: { in: ['reserved', 'filed'] },
    }, data: { stage: 'complete', candidates: Prisma.DbNull } })
    await tx.teamPracticeReview.deleteMany({ where: unsealed(payload) })
  })

export const completeConsolidation = (prisma: PrismaClient, payload: RunMemoryConsolidateJobPayload) =>
  prisma.$transaction(async tx => {
    await lockPracticeMemory(recallLedgerDbOf(tx), payload.source.teamId)
    return tx.memoryConsolidationProgress.updateMany({ where: {
      runId: payload.runId, teamId: payload.source.teamId, stage: 'sealed',
    }, data: { stage: 'complete' } })
  })

const enqueueExplicit = (prisma: PrismaClient, proposal: Proposal) => prisma.$transaction(async tx => {
  await lockPracticeMemory(recallLedgerDbOf(tx), proposal.teamId)
  const [run] = await tx.$queryRaw<{ expires: Date }[]>`SELECT clock_timestamp() + interval '24 hours' AS expires
    FROM runs WHERE id = ${proposal.runId}::uuid
    AND memory_consolidation_started_at IS NULL FOR UPDATE`
  if (!run) throw new Error('Practice batch already closed.')
  const count = await tx.teamPracticeReview.count({ where: { runId: proposal.runId, attempt: 0 } })
  if (count >= nominationCap) return 'full'
  await tx.teamPracticeReview.createMany({
    data: [{ ...proposal, expiresAt: run.expires, version: practiceVersion(proposal.draft), attempt: 0 }],
    skipDuplicates: true })
  return 'queued'
})

/** No team, run, evidence identifiers or classification flags come from tool arguments. */
export const nominatePractice = async (prisma: PrismaClient, input: Binding & {
  messageId: string; kind: string; body: string; details: unknown
}) => {
  const { runId, agentId, teamId, requesterId } = input
  const kind = practiceKind.parse(input.kind)
  const { replaces, ...details } = practiceDetails.extend({ replaces: z.string().uuid().optional() })
    .parse(input.details)
  const draft = canonicalEntry(kind, { ...details, body: input.body })
  const run = await prisma.run.findFirst({ where: { id: runId, agentId, triggerMessageId: input.messageId,
    agent: { visibility: 'team', agentKind: 'shared', memoryEnabled: true, deletedAt: null },
    thread: { channel: { project: { OR: [{ teamId }, { teamId: null, teams: { some: { id: teamId } } }] } } } },
  select: { id: true } })
  if (!run) throw new Error('Practice unavailable for this source.')
  const result = await enqueueExplicit(prisma, { runId, agentId, teamId, requesterId, kind,
    slot: 'explicit:' + practiceFingerprint(draft), draft,
    evidence: { messageIds: [input.messageId], original: draft.body,
      replaces: replaces ? [replaces] : [], tools: [] } })
  if (result === 'full') return 'Not submitted. This run has reached its limit of four team nominations.'
  // Identical receipt on conflicts: no oracle for other rooms' rejected proposals.
  return 'Submitted for private review unless already nominated. Limit four per run. Do not assume publication.'
}

// Commit all nominations, the common source snapshot and the review job together.
// The queue contains only the original authorised payload, never draft text.
export const savePracticeBatch = (prisma: PrismaClient, payload: RunMemoryConsolidateJobPayload):
NonNullable<ConsolidationConfig['savePracticeBatch']> => async (messages, candidates, eligible) => {
  const binding = practiceBinding(payload)
  const suggestions = candidates.flatMap(({ candidate, text }) => {
    if (!candidate.learning) return []
    try {
      const kind = practiceKind.parse(candidate.kind)
      const evidence = practiceEvidence.parse({ messageIds: candidate.sourceMessageIds, original: candidate.content,
        ...(candidate.about ? { about: candidate.about } : {}),
        replaces: candidate.replaces ?? [], tools: candidate.learning.toolNames })
      const draft = canonicalEntry(kind, { title: candidate.learning.descriptor,
        applicability: candidate.learning.applicability, body: text, examples: [] })
      return [{ ...binding, kind, evidence, draft, slot: 'automatic:' + practiceFingerprint(draft),
        version: practiceVersion(draft), attempt: 0 }]
    } catch {
      // Invalid or incomplete projections have no team audience.
      return []
    }
  })
  const sourceDigest = practiceSourceDigest(messages)
  await retryPracticeTransaction(() => prisma.$transaction(async tx => {
    await lockPracticeMemory(recallLedgerDbOf(tx), binding.teamId)
    const sealed = await tx.memoryConsolidationProgress.updateMany({ where: {
      runId: payload.runId, teamId: binding.teamId, stage: 'filed', sourceDigest,
    }, data: { stage: 'sealed', candidates: Prisma.DbNull } })
    if (!sealed.count) return
    if (!eligible) {
      await tx.teamPracticeReview.deleteMany({ where: unsealed(payload) })
      return
    }
    await tx.$executeRaw`DELETE FROM team_practice_reviews WHERE run_id=${binding.runId}::uuid
      AND team_id=${binding.teamId}::uuid AND decision='pending' AND source_digest IS NULL AND attempt=0
      AND expires_at <= clock_timestamp()`
    let count = await tx.teamPracticeReview.count({ where: { ...binding, attempt: 0 } })
    for (const proposal of suggestions) {
      if (count >= nominationCap) break
      count += (await tx.teamPracticeReview.createMany({ data: [proposal], skipDuplicates: true })).count
    }
    if (!count) return
    await tx.teamPracticeReview.updateMany({ where: unsealed(payload),
      data: { sourceDigest } })
    await tx.$executeRaw`UPDATE team_practice_reviews SET expires_at=now() + interval '15 minutes'
      WHERE run_id=${binding.runId}::uuid AND decision='pending' AND expires_at IS NULL
        AND source_digest=${sourceDigest}`
    await enqueueQueueJob(tx, { topic: PRACTICE_REVIEW_TOPIC, payload,
      idempotencyKey: `memory-practice-review:${payload.runId}` })
  }))
}
