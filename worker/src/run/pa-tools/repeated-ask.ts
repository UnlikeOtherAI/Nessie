import { captureNodeFault } from '@nessie/error-reporting/node'
import { RunOrganisationModelPinSchema } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

/**
 * Somebody asks for something this agent had already saved
 * (docs/standards/agent-memories.md → "When a saved wish was not followed").
 * The reply they were unhappy with is the agent's last answer to them in this
 * conversation, and its recall receipts say whether the memory was in front of
 * the model then. That tells a fault of ours from one of the model's, with no
 * judgement and no words read.
 */
export type UnfollowedCause =
  /** The run was never shown it: recall lost it, or five newer ones came first. */
  | 'not_shown'
  /** The run was shown it and answered otherwise. */
  | 'not_followed'

export const traceUnfollowedMemory = async (
  prisma: Pick<PrismaClient, 'run' | 'thoughtRecall'>,
  input: {
    agentId: string
    channelId: string
    heldSince: Date
    /** The runs that saved it or were asked for it again: each was told there and then. */
    toldRunIds: readonly string[]
    kind: string
    memoryId: string
    runId: string
    userId: string
  },
): Promise<UnfollowedCause | null> => {
  const answered = await prisma.run.findFirst({
    where: {
      agentId: input.agentId, id: { not: input.runId }, status: 'completed',
      thread: { channelId: input.channelId }, triggerMessage: { role: 'user', userId: input.userId },
    },
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    select: { agent: { select: { model: true, provider: true } }, delegationInvocationId: true, id: true,
      organisationModelPin: true, personalInferenceSnapshot: true, startedAt: true, ticketWorkId: true,
      triggerId: true },
  })
  // A schedule, a delegated child, ticket work and a run on a person's own
  // plan are never told these, so nothing went wrong in one.
  if (!answered || answered.delegationInvocationId || answered.personalInferenceSnapshot !== null
    || answered.ticketWorkId || answered.triggerId) return null
  const told = input.toldRunIds.includes(answered.id)
  if (!told && (!answered.startedAt || answered.startedAt <= input.heldSince)) return null
  const shown = told || await prisma.thoughtRecall.count({
    where: { runId: answered.id, thoughtId: input.memoryId, wasInjected: true } }) > 0
  const cause: UnfollowedCause = shown ? 'not_followed' : 'not_shown'
  const pin = RunOrganisationModelPinSchema.safeParse(answered.organisationModelPin)
  const model = pin.success ? pin.data.model : answered.agent.model ?? 'default'
  const provider = pin.success ? pin.data.provider : answered.agent.provider ?? 'default'
  // Ids and codes only. What the person said stays in their conversation.
  console.warn('[worker.memory] a saved memory had to be asked for again', {
    cause, kind: input.kind, memoryId: input.memoryId, model, runId: answered.id })
  captureNodeFault(new Error('A saved memory had to be asked for again'), {
    component: 'worker', faultCode: `saved_memory_${cause}`, fingerprint: ['saved_memory', cause, input.kind, model],
    level: 'warning', phase: 'memory_recall', provider,
  })
  return cause
}
