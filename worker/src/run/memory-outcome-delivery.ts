import { z } from 'zod'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, RememberSourceSchema } from '@nessie/schemas'
import { mirrorRememberLearningState, recallLedgerDbOf } from '@nessie/memory'

import { runMemoryPerson, type LearnedMemoryService } from './learned-memory.js'

const ReportSchema = z.object({
  actorContext: AuthorizedActionContextSchema,
  eventId: z.string(), recallId: z.string().uuid(), thoughtId: z.string().uuid(), runId: z.string().uuid(),
  rememberRevisionId: z.string(), rememberBundleHash: z.string(),
  kind: z.enum(['applied', 'outcome']).default('outcome'),
  sourceSpans: z.array(RememberSourceSchema).max(100).default([]),
  outcome: z.enum(['pass', 'fail']).nullable().default(null),
  source: z.enum(['verifier', 'next_turn', 'reaction', 'terminal']).nullable().default(null),
})

/** Durable, idempotent delivery. A service failure leaves the queue job available for retry. */
export const deliverMemoryOutcome = async (
  deps: { prisma: PrismaClient; learnedMemory: LearnedMemoryService | null }, payload: unknown,
): Promise<void> => {
  const report = ReportSchema.parse(payload)
  if (report.kind === 'outcome') {
    const applied = await deps.prisma.queueJob.findUnique({ where: {
      idempotencyKey: `memory-use:${report.recallId}:applied` }, select: { status: true } })
    if (applied && applied.status !== 'completed') throw new Error('The applied-memory receipt must be delivered first.')
  }
  const live = await deps.prisma.thought.findFirst({ where: { id: report.thoughtId,
    organizationId: report.actorContext.tenant.organizationId, deletedAt: null }, select: { id: true } })
  if (!live) return // Forget wins over an older queued report.
  if (!deps.learnedMemory) throw new Error('The memory service is unavailable for a queued outcome.')
  const run = await deps.prisma.run.findUnique({ where: { id: report.runId },
    select: { agentId: true, thread: { select: { channelId: true } } } })
  const teamId = report.actorContext.tenant.teamId
  if (!run || !teamId) throw new Error('The outcome has no live run or team.')
  const person = await runMemoryPerson(deps.prisma, report.actorContext, {
    agentId: run.agentId, channelId: run.thread.channelId, runId: report.runId, teamId,
  })
  if (!person) throw new Error('The outcome author no longer has a usable memory delegation.')
  await deps.learnedMemory.client.human('use', {
    eventId: report.eventId, revisionId: report.rememberRevisionId, bundleHash: report.rememberBundleHash,
    runId: report.runId, kind: report.kind, outcome: report.outcome, reason: report.source,
    mode: report.source === 'verifier' ? 'evaluation' : 'production',
    contextTokens: 0, cost: 0, elapsedMs: 0, interventions: 0, sourceSpans: report.sourceSpans, toolCallIds: [],
  }, person)
  // Re-read current authority after delivery; an old pass receipt cannot overwrite a newer failure.
  const current = await deps.learnedMemory.client.human('materialise', {
    revisionId: report.rememberRevisionId, mode: 'inspection', maxTokens: 1_000_000,
  }, person)
  if (current.status !== 'materialised') throw new Error(`Memory lifecycle unavailable: ${current.reason}`)
  const revision = current.revision
  if (revision.revisionId !== report.rememberRevisionId) throw new Error('The outcome revision changed.')
  await mirrorRememberLearningState(recallLedgerDbOf(deps.prisma), { thoughtId: report.thoughtId,
    revisionId: report.rememberRevisionId, state: revision.state, stateReason: revision.stateReason ?? null,
    stateAt: revision.stateAt ?? revision.createdAt })
  if (report.outcome === 'fail' && ['suspended', 'stale', 'rejected', 'superseded', 'tombstoned'].includes(revision.state)) {
    await deps.prisma.$executeRaw`UPDATE thoughts SET metadata = metadata - 'remember_pending_failure'
      WHERE id = ${report.thoughtId}::uuid AND metadata->>'remember_revision_id' = ${report.rememberRevisionId}
        AND metadata->>'remember_pending_failure' = ${report.eventId}`
  }
}
