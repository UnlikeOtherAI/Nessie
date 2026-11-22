import type { AuthorizedActionContext } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'

import { AgentCardResumeStateSchema } from './agent-cards.js'
import { resumeRunWithNarrativeAdmission } from '@nessie/worker/checkpoint-admission'

/**
 * Answering a card, in the two halves every way of answering one shares: a
 * press (`respondToAgentCard`) and a person's own words in a one-on-one room
 * (`answerWaitingCardInChat`). One copy of each, so the claim-once discipline
 * cannot be got subtly wrong in a second
 * (docs/standards/agent-cards.md → "One authority, one pointer").
 */

/**
 * The one conditional UPDATE every answer makes. `status = 'open'` in the
 * WHERE is what gives a press racing another press, the expiry sweep or a
 * typed reply exactly one winner: the loser's UPDATE waits on the row lock and
 * then matches nothing. False when somebody else won.
 */
export const claimOpenAgentCard = async (
  tx: Prisma.TransactionClient,
  card: { expiresAt: Date | null; id: string; mailCompose?: unknown },
  data: Prisma.AgentCardUncheckedUpdateManyInput,
): Promise<boolean> => {
  const claimed = await tx.agentCard.updateMany({
    data,
    where: {
      id: card.id,
      status: 'open',
      ...(card.mailCompose ? { resolvedActionKey: null } : {}),
      ...(card.expiresAt ? { expiresAt: { gt: new Date() } } : {}),
    },
  })
  return claimed.count === 1
}

/**
 * Bring back the run parked on a `wait: true` card through the shared resume
 * core, and record which run carries on. Null when no run waits on the card,
 * or what it parked with no longer parses, so the caller wakes the agent some
 * other way. A refusal from the core (`ResumeRollback`) is the caller's to
 * handle: it aborts whatever the caller's transaction claimed.
 */
export const resumeRunWaitingOnCard = async (
  tx: Prisma.TransactionClient,
  card: { id: string; organizationId: string; resumeState: unknown; waitRunId: string | null },
  resumedByUserId: string, reader?: AuthorizedActionContext,
): Promise<string | null> => {
  if (!card.waitRunId) return null
  const resumeState = AgentCardResumeStateSchema.safeParse(card.resumeState)
  if (!resumeState.success) return null
  const resumed = await resumeRunWithNarrativeAdmission(tx, {
    eventPayload: { fromCardId: card.id },
    interactive: resumeState.data.interactive,
    organizationId: card.organizationId,
    queueKeyPrefix: 'run:card',
    resumeActorContext: resumeState.data.actorContext,
    // The respondent, who need not be whoever the parked run acted as.
    resumedByUserId,
    runId: card.waitRunId,
    suspendedStatus: 'waiting_input',
    triggerMessageId: resumeState.data.messageId,
  }, reader)
  await tx.agentCard.update({ data: { resumedByRunId: resumed.runId }, where: { id: card.id } })
  return resumed.runId
}
