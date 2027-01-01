import { Prisma, type ChannelSystemType, type PrismaClient } from '@prisma/client'
import { isOneOnOneAgentRoom } from '@nessie/runtime'
import { AgentCardSpecSchema, PERSON_MESSAGE_AUTHORSHIP, type AgentCardSpec } from '@nessie/schemas'
import { findTicketWorkThread, ResumeRollback } from '@nessie/team-admin'
import { prepareNarrativeReader } from '@nessie/worker/checkpoint-admission'

import { claimOpenAgentCard, resumeRunWaitingOnCard } from './agent-card-claim.js'
import type { ClosedAgentCard } from './agent-card-closed-announce.js'
import type { CreateThreadMessageInput } from './message-create-contract.js'

/**
 * A typed reply answers a waiting card
 * (docs/standards/agent-cards.md → "A typed reply answers a waiting card").
 *
 * In a conversation whose only person is the one talking and whose one agent
 * is the card's, a top-level message from a respondent, sent while that
 * agent has posted a `wait: true` card, resumes the run after parking with that
 * message as the answer. It is structural: nothing reads the message to decide
 * whether it is an answer — in that room the waiting agent is the only one it
 * can be for. Anywhere else, or when any condition fails, the message pends
 * behind the parked run exactly as it always has.
 */

export type ChatAnsweredCard = ClosedAgentCard & { status: 'cancelled' | 'resolved' }

type WaitingCard = {
  browserLogin: Prisma.JsonValue
  executorAccessChangeId: string | null
  executorWorkspacePromotionId: string | null
}

/**
 * Words answer a card of choices and plain inputs. A card that asks for a
 * secret, a sign-in or a machine review cannot be answered in a chat message:
 * it closes, the run still resumes, and the agent reads what the person said —
 * a password typed into the chat is intercepted there as it always is.
 */
const wordsCanAnswer = (card: WaitingCard, spec: AgentCardSpec): boolean =>
  card.browserLogin === null
  && card.executorAccessChangeId === null
  && card.executorWorkspacePromotionId === null
  && !spec.blocks.some((block) => block.type === 'secret')

/** Pin the open card the send observed. A later card in the same room cannot take these words.
 * Prepare the original reader outside the send transaction, once the parked state exists. */
export const prepareWaitingCardChatAnswer = async (
  prisma: PrismaClient, input: CreateThreadMessageInput,
  channel: { id: string; members: readonly { user: { id: string } }[]; organizationId: string;
    systemChannelType: ChannelSystemType | null; teamId: string; type: string },
  channelAgents: readonly { id: string; principalUserId?: string }[],
) => {
  const agent = channelAgents[0]
  if (!agent || !isOneOnOneAgentRoom({ ...channel, memberCount: channel.members.length }, channelAgents)
    || channel.members[0]?.user.id !== input.userId || input.ticketWorkSteer || input.admitTicketReference
    || input.admitInvestigation || input.explicitGoalIntent || input.wireframeContext || input.clientsEmailRequest
    || input.directTextRecipientId || input.creditBudgetIntent
    || input.agentMentions?.some(mention =>
      mention.agentId !== agent.id || mention.principalUserId !== agent.principalUserId)) return null

  const member = { userId: input.userId }
  const binding = { agentId: agent.id, principalUserId: agent.principalUserId ?? null }
  const room: Prisma.ChannelWhereInput = {
    type: 'dm', teamId: channel.teamId, systemChannelType: channel.systemChannelType,
    members: { some: member, every: member }, agentBindings: { some: binding, every: binding },
  }
  const typed = input.authorship === PERSON_MESSAGE_AUTHORSHIP && input.actorContext?.actor.actorType === 'user'
    && input.actorContext.actor.actorId === input.userId && Boolean(input.content.trim())
  const waitStates: Prisma.AgentCardWhereInput[] = [
    { waitRun: { is: { status: 'waiting_input', cancelRequestedAt: null } } },
  ]
  if (typed) waitStates.push({
    channel: room,
    resumeState: { equals: Prisma.DbNull }, waitRunId: { equals: prisma.agentCard.fields.runId },
    waitRun: { is: { status: 'running', cancelRequestedAt: null, agentId: agent.id, threadId: input.threadId,
      OR: [{ principalUserId: null }, { principalUserId: input.userId }] } },
  })
  const scope: Prisma.AgentCardWhereInput = {
    tregConsentKey: null,
    agentId: agent.id, threadId: input.threadId, channelId: channel.id, organizationId: channel.organizationId,
    message: { threadId: input.threadId, deletedAt: null, basisScopes: { none: {} },
      OR: [{ rootMessageId: null }, { rootMessage: { deletedAt: null } }] },
    OR: [{ respondentUserIds: { isEmpty: true } }, { respondentUserIds: { has: input.userId } }],
    AND: [{ OR: waitStates }],
  }
  const card = await prisma.agentCard.findFirst({
    where: { AND: [scope, { status: 'open', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }] },
    orderBy: { createdAt: 'desc' },
    select: { id: true, channelId: true, threadId: true, organizationId: true, messageId: true,
      waitRunId: true, waitRun: { select: { status: true } }, expiresAt: true, resumeState: true,
      browserLogin: true, executorAccessChangeId: true, executorWorkspacePromotionId: true, spec: true },
  })
  if (!card?.waitRunId) return null
  const spec = AgentCardSpecSchema.safeParse(card.spec)
  if (!spec.success) return null
  const waitingForPark = card.waitRun?.status === 'running'
  const reader = waitingForPark ? undefined : await prepareNarrativeReader(prisma, { id: card.waitRunId },
    { actor: input.actorContext, admission: input.humanAuthority })
  const status: ChatAnsweredCard['status'] = wordsCanAnswer(card, spec.data) ? 'resolved' : 'cancelled'
  // Recheck the observed audience even if the worker parks before the send claims the card.
  return { card, scope: waitingForPark ? { ...scope, channel: room } : scope, reader, waitingForPark, status }
}

/** Store the person's own message as the answer under the same one-use claim as a button press. */
export const answerWaitingCardInChat = async (
  tx: Prisma.TransactionClient, prepared: Awaited<ReturnType<typeof prepareWaitingCardChatAnswer>>,
  messageId: string, userId: string,
): Promise<ChatAnsweredCard | null> => {
  if (!prepared || await findTicketWorkThread(tx, prepared.card.threadId)) return null
  const { card, scope, status, reader, waitingForPark } = prepared
  // A claim that wins and then cannot resume its run — the run moved on, its
  // checkpoint was taken — is undone on its own, and the message pends as it
  // would have anyway. Only the resume core's own refusals are caught.
  await tx.$executeRaw(Prisma.sql`SAVEPOINT agent_card_chat_answer`)
  try {
    const claimed = await claimOpenAgentCard(tx, card, {
      resolvedAt: new Date(),
      resolvedByUserId: userId,
      responseMessageId: messageId,
      status,
    }, { ...scope, waitRunId: card.waitRunId })
    if (claimed && !waitingForPark && (await resumeRunWaitingOnCard(tx, card, userId, reader)) === null) {
      throw new ResumeRollback('invalid_resume_state')
    }
    await tx.$executeRaw(Prisma.sql`RELEASE SAVEPOINT agent_card_chat_answer`)
    return claimed
      ? {
          channelId: card.channelId,
          id: card.id,
          messageId: card.messageId,
          organizationId: card.organizationId,
          status,
          threadId: card.threadId,
        }
      : null
  } catch (error) {
    if (!(error instanceof ResumeRollback)) throw error
    await tx.$executeRaw(Prisma.sql`ROLLBACK TO SAVEPOINT agent_card_chat_answer`)
    await tx.$executeRaw(Prisma.sql`RELEASE SAVEPOINT agent_card_chat_answer`)
    return null
  }
}
