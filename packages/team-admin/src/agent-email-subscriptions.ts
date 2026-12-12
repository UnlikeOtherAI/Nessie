import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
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
  const own = await db.operationReceipt.findUnique({
    select: { status: true },
    where: { scopeKind_scopeId_operationKey: {
      scopeKind: OPERATION_RECEIPT_SCOPE.AGENT_EMAIL_SUBSCRIPTION,
      scopeId: input.agentId,
      operationKey: input.userId,
    } },
  })
  return { subscribed: own?.status === input.teamId, unavailable: input.unavailable }
}

/** The person's own switch, saved on press. Off removes the row; on is idempotent. */
export const setAgentEmailSubscription = async (db: Db, input: {
  agentId: string
  organizationId: string
  teamId: string
  userId: string
  subscribed: boolean
}): Promise<void> => {
  const key = {
    scopeKind: OPERATION_RECEIPT_SCOPE.AGENT_EMAIL_SUBSCRIPTION,
    scopeId: input.agentId,
    operationKey: input.userId,
  }
  if (!input.subscribed) {
    await db.operationReceipt.deleteMany({ where: key })
    return
  }
  await db.operationReceipt.upsert({
    create: { ...key, id: randomUUID(), organizationId: input.organizationId, status: input.teamId },
    update: { organizationId: input.organizationId, status: input.teamId },
    where: { scopeKind_scopeId_operationKey: key },
  })
}

/** Everyone in the team who has the agent's emails on, oldest first. */
export const listAgentEmailSubscriptions = async (db: Db, input: { agentId: string; teamId: string }) => {
  const rows = await db.operationReceipt.findMany({
    orderBy: { createdAt: 'asc' },
    select: { id: true, operationKey: true },
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.AGENT_EMAIL_SUBSCRIPTION,
      scopeId: input.agentId,
      status: input.teamId,
    },
  })
  if (rows.length === 0) return []
  const users = await db.user.findMany({
    where: { id: { in: rows.map((row) => row.operationKey) } },
    select: { id: true, email: true, uoaSub: true },
  })
  const userById = new Map(users.map((u) => [u.id, { email: u.email, uoaSub: u.uoaSub }]))
  return rows.flatMap((row) => {
    const user = userById.get(row.operationKey)
    if (!user) return []
    return [{ id: row.id ?? row.operationKey, userId: row.operationKey, user }]
  })
}
export type AgentEmailSubscriptionRow = Awaited<ReturnType<typeof listAgentEmailSubscriptions>>[number]
