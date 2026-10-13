import { Prisma, type PrismaClient } from '@prisma/client'
import { companyMessageHistoryWhere, isOneOnOneAgentRoom,
  resolveCompanyHistoryPolicy, type CompanyHistoryPolicy } from '@nessie/runtime'
import { AgentCardSpecSchema, type AgentCardSpec } from '@nessie/schemas'
import { findTicketWorkThread } from '@nessie/team-admin'

import { claimOpenAgentCard, resumeRunWaitingOnCard } from './agent-card-claim.js'
import type { ClosedAgentCard } from './agent-card-closed-announce.js'
import { ResumeRollback } from '@nessie/team-admin'

/**
 * A typed reply answers a waiting card
 * (docs/standards/agent-cards.md → "A typed reply answers a waiting card").
 *
 * In a conversation whose only person is the one talking and whose one agent
 * is the card's, a top-level message from a respondent, sent while that
 * agent's run is parked on a `wait: true` card, resumes the run with that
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

type CardRoom = {
  members: readonly unknown[]
  organizationId: string
  systemChannelType: string | null
  type: string
}

/** Resolve old-card authority before the send transaction; recent text needs no paid proof. */
export const prepareChatCardHistory = async (
  prisma: PrismaClient, channel: CardRoom, agents: readonly { id: string }[], threadId: string,
): Promise<CompanyHistoryPolicy> => {
  const since = new Date(Date.now() - 14 * 24 * 60 * 60_000)
  const recent: CompanyHistoryPolicy = { kind: 'unavailable', since }
  const agent = agents[0]
  if (!agent || !isOneOnOneAgentRoom({ memberCount: channel.members.length,
    systemChannelType: channel.systemChannelType, type: channel.type }, agents)) return recent
  const waiting = await prisma.agentCard.findFirst({
    where: { agentId: agent.id, organizationId: channel.organizationId, threadId,
      status: 'open', waitRun: { is: { status: 'waiting_input' } } },
    orderBy: { createdAt: 'desc' }, select: { message: { select: { createdAt: true } } },
  })
  return waiting && waiting.message.createdAt < since
    ? resolveCompanyHistoryPolicy(prisma, channel.organizationId) : recent
}

/**
 * Inside the send's own transaction, after the message row is written: claim
 * the room agent's waiting card with that message as its answer and resume the
 * run, or return null and leave the message to its ordinary path. The claim is
 * the same conditional UPDATE a press makes, so a press racing the message has
 * one winner, and the caller must not also wake the agent for this message —
 * the resumed run is its answer.
 */
export const answerWaitingCardInChat = async (
  tx: Prisma.TransactionClient,
  input: {
    channel: CardRoom
    channelAgents: readonly { id: string }[]
    historyPolicy: CompanyHistoryPolicy
    messageId: string
    threadId: string
    userId: string
  },
): Promise<ChatAnsweredCard | null> => {
  const room = {
    memberCount: input.channel.members.length,
    systemChannelType: input.channel.systemChannelType,
    type: input.channel.type,
  }
  const agent = input.channelAgents[0]
  if (!agent || !isOneOnOneAgentRoom(room, input.channelAgents)) return null
  const now = new Date()
  const card = await tx.agentCard.findFirst({
    where: {
      agentId: agent.id,
      organizationId: input.channel.organizationId,
      message: { is: companyMessageHistoryWhere(input.historyPolicy) },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      status: 'open',
      threadId: input.threadId,
      waitRun: { is: { status: 'waiting_input' } },
    },
    orderBy: { createdAt: 'desc' },
    select: {
      browserLogin: true,
      channelId: true,
      executorAccessChangeId: true,
      executorWorkspacePromotionId: true,
      expiresAt: true,
      id: true,
      message: { select: { basisScopes: { select: { scopeId: true }, take: 1 } } },
      messageId: true,
      organizationId: true,
      respondentUserIds: true,
      resumeState: true,
      spec: true,
      threadId: true,
      waitRunId: true,
    },
  })
  if (!card) return null
  if (card.respondentUserIds.length > 0 && !card.respondentUserIds.includes(input.userId)) return null
  // A press inherits the card message's disclosure basis; a typed message
  // does not, so a restricted card is answered only by pressing it.
  if (card.message.basisScopes.length > 0) return null
  // A ticket's work thread is steered through its own path, never by a card.
  if (await findTicketWorkThread(tx, input.threadId)) return null
  const spec = AgentCardSpecSchema.safeParse(card.spec)
  if (!spec.success) return null
  const status = wordsCanAnswer(card, spec.data) ? 'resolved' : 'cancelled'

  // A claim that wins and then cannot resume its run — the run moved on, its
  // checkpoint was taken — is undone on its own, and the message pends as it
  // would have anyway. Only the resume core's own refusals are caught.
  await tx.$executeRaw(Prisma.sql`SAVEPOINT agent_card_chat_answer`)
  try {
    const claimed = await claimOpenAgentCard(tx, card, {
      resolvedAt: now,
      resolvedByUserId: input.userId,
      responseMessageId: input.messageId,
      status,
    })
    if (claimed && (await resumeRunWaitingOnCard(tx, card, input.userId)) === null) {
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
    return null
  }
}
