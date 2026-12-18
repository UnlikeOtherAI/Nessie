import { captureNodeFault } from '@nessie/error-reporting/node'
import { RunOrganisationModelPinSchema } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import { previousReplyRunId } from '../memory-outcomes.js'

/**
 * Somebody says a reply went without something this agent had already saved
 * (docs/standards/agent-memories.md → "When a saved wish was not followed").
 * Which reply is a structural fact, the one right before their message, and
 * its recall receipts say whether the memory was in front of the model then.
 * That tells a fault of recall's from one of the model's.
 */
export type UnfollowedCause =
  /** The run never saw it: recall did not bring it, or newer ones filled the block. */
  | 'not_shown'
  /** The run saw it and answered otherwise. */
  | 'not_followed'

export type UnfollowedMemory = { cause: UnfollowedCause; model: string; provider: string; runId: string }

/** Null when the reply before is not theirs from this agent, or could not have known the memory. */
export const traceUnfollowedMemory = async (
  prisma: Pick<PrismaClient, 'message' | 'run' | 'thoughtRecall'>,
  input: {
    agentId: string
    /** Their message; the first of them when several were answered together. */
    complaint: { createdAt: Date; id: string; rootMessageId: string | null }
    heldSince: Date
    /** A run may have been refused it on purpose (its recall floor), so its absence proves nothing. */
    mayHaveBeenKeptOut: boolean
    memoryId: string
    threadId: string
    /** The runs that saved it or were asked for it again: each was told there and then. */
    toldRunIds: readonly string[]
    userId: string
  },
): Promise<UnfollowedMemory | null> => {
  const { complaint } = input
  const runId = await previousReplyRunId(prisma, { createdAt: complaint.createdAt, messageId: complaint.id,
    rootMessageId: complaint.rootMessageId, threadId: input.threadId })
  if (!runId) return null
  const answered = await prisma.run.findFirst({
    where: { agentId: input.agentId, id: runId, triggerMessage: { role: 'user', userId: input.userId } },
    select: { agent: { select: { model: true, provider: true } }, delegationInvocationId: true,
      organisationModelPin: true, personalInferenceSnapshot: true, startedAt: true, ticketWorkId: true,
      triggerId: true },
  })
  // A schedule, a delegated child, ticket work and a run on a person's own
  // plan are never told these, so nothing went wrong in one.
  if (!answered || answered.delegationInvocationId || answered.personalInferenceSnapshot !== null
    || answered.ticketWorkId || answered.triggerId) return null
  const told = input.toldRunIds.includes(runId)
  if (!told && (!answered.startedAt || answered.startedAt <= input.heldSince)) return null
  // In the prompt, found by a search of its own, or opened.
  const shown = told || await prisma.thoughtRecall.count({ where: { runId, thoughtId: input.memoryId,
    OR: [{ wasInjected: true }, { wasReferenced: true }, { appliedAt: { not: null } }] } }) > 0
  if (!shown && input.mayHaveBeenKeptOut) return null
  const pin = RunOrganisationModelPinSchema.safeParse(answered.organisationModelPin)
  return {
    cause: shown ? 'not_followed' : 'not_shown',
    model: pin.success ? pin.data.model : answered.agent.model ?? 'default',
    provider: pin.success ? pin.data.provider : answered.agent.provider ?? 'default',
    runId,
  }
}

/** Ids and codes only. What the person said stays in their conversation. */
export const reportUnfollowedMemory = (
  { cause, model, provider, runId }: UnfollowedMemory, memory: { id: string; kind: string },
): void => {
  console.warn('[worker.memory] a saved memory had to be asked for again', {
    cause, kind: memory.kind, memoryId: memory.id, model, runId })
  captureNodeFault(new Error('A saved memory had to be asked for again'), {
    component: 'worker', faultCode: `saved_memory_${cause}`, fingerprint: ['saved_memory', cause, memory.kind, model],
    level: 'warning', phase: 'memory_recall', provider,
  })
}
