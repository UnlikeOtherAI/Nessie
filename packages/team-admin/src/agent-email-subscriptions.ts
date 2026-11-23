import type { Prisma, PrismaClient } from '@prisma/client'
import { isExplicitToolGranted } from '@nessie/runtime'
import type { AgentEmailSubscriptionState, AgentEmailSubscriptionUnavailable } from '@nessie/schemas'

/*
 * Who asked an agent to email them (docs/standards/agent-email-subscribers.md).
 * A row is one person's own switch for one agent in one team; nobody switches
 * it for somebody else, and no address is kept here. The API decides who may
 * read and press the switch; the worker reads the rows when it sends.
 */

type Db = PrismaClient | Prisma.TransactionClient

export const AGENT_EMAIL_SUBSCRIBERS_TOOL_ID = 'email_subscribers_send'

/** Why the switch cannot be on, from the server's email and the agent's own grant. */
export const agentEmailSubscriptionUnavailable = (input: {
  emailConfigured: boolean
  toolPolicy: unknown
}): AgentEmailSubscriptionUnavailable | null => {
  if (!input.emailConfigured) return 'email_unconfigured'
  return isExplicitToolGranted(input.toolPolicy, AGENT_EMAIL_SUBSCRIBERS_TOOL_ID) ? null : 'not_granted'
}

export const readAgentEmailSubscription = async (db: Db, input: {
  agentId: string
  teamId: string
  userId: string
  unavailable: AgentEmailSubscriptionUnavailable | null
}): Promise<AgentEmailSubscriptionState> => {
  const own = await db.agentEmailSubscription.findUnique({ select: { teamId: true },
    where: { agentId_userId: { agentId: input.agentId, userId: input.userId } } })
  return { subscribed: own?.teamId === input.teamId, unavailable: input.unavailable }
}

/** The person's own switch, saved on press. Off removes the row; on is idempotent. */
export const setAgentEmailSubscription = async (db: Db, input: {
  agentId: string
  organizationId: string
  teamId: string
  userId: string
  subscribed: boolean
}): Promise<void> => {
  const key = { agentId_userId: { agentId: input.agentId, userId: input.userId } }
  if (!input.subscribed) {
    await db.agentEmailSubscription.deleteMany({ where: { agentId: input.agentId, userId: input.userId } })
    return
  }
  await db.agentEmailSubscription.upsert({
    create: { agentId: input.agentId, organizationId: input.organizationId, teamId: input.teamId,
      userId: input.userId },
    update: { organizationId: input.organizationId, teamId: input.teamId },
    where: key,
  })
}

/** Everyone in the team who has the agent's emails on, oldest first. */
export const listAgentEmailSubscriptions = (db: Db, input: { agentId: string; teamId: string }) =>
  db.agentEmailSubscription.findMany({
    orderBy: { createdAt: 'asc' },
    select: { id: true, userId: true, user: { select: { email: true, uoaSub: true } } },
    where: { agentId: input.agentId, teamId: input.teamId },
  })
export type AgentEmailSubscriptionRow = Awaited<ReturnType<typeof listAgentEmailSubscriptions>>[number]
