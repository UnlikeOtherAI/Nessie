import { z } from 'zod'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

import { runMemoryPerson, type LearnedMemoryService } from './learned-memory.js'

const ReportSchema = z.object({
  actorContext: AuthorizedActionContextSchema,
  eventId: z.string(), recallId: z.string().uuid(), thoughtId: z.string().uuid(), runId: z.string().uuid(),
  rememberRevisionId: z.string(), rememberBundleHash: z.string(),
  outcome: z.enum(['pass', 'fail']), source: z.enum(['verifier', 'next_turn', 'reaction', 'terminal']),
})

/** Durable, idempotent delivery. A service failure leaves the queue job available for retry. */
export const deliverMemoryOutcome = async (
  deps: { prisma: PrismaClient; learnedMemory: LearnedMemoryService | null }, payload: unknown,
): Promise<void> => {
  const report = ReportSchema.parse(payload)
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
    runId: report.runId, kind: 'outcome', outcome: report.outcome, reason: report.source,
    mode: report.source === 'verifier' ? 'evaluation' : 'production',
    contextTokens: 0, cost: 0, elapsedMs: 0, interventions: 0, sourceSpans: [], toolCallIds: [],
  }, person)
  // Re-read current authority after delivery; an old pass receipt cannot overwrite a newer failure.
  const current = await deps.learnedMemory.client.human('materialise', {
    revisionId: report.rememberRevisionId, mode: 'inspection', maxTokens: 1_000_000,
  }, person)
  if (current.status !== 'materialised') throw new Error(`Memory lifecycle unavailable: ${current.reason}`)
  const revision = current.revision
  await deps.prisma.$executeRawUnsafe(`UPDATE thoughts SET metadata = jsonb_set(metadata, '{learning}',
    (metadata->'learning') || jsonb_build_object('state', $3::text, 'stateReason', $4::jsonb,
      'stateAt', $5::bigint)), updated_at = now()
    WHERE id = $1::uuid AND deleted_at IS NULL AND metadata->>'remember_revision_id' = $2
      AND metadata->'learning' IS NOT NULL
      AND COALESCE((metadata->'learning'->>'stateAt')::bigint, 0) <= $5::bigint`,
  report.thoughtId, report.rememberRevisionId, revision.state, JSON.stringify(revision.stateReason ?? null),
  revision.stateAt ?? revision.createdAt)
}
