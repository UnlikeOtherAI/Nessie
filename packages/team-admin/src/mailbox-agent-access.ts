import type { Prisma, PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere, type VisibleAgentWhereInput } from '@nessie/db'

import { MailboxConnectionError } from './mailbox-connections.js'

/** The org assistant delegates only the private mailbox owner's identity. */
export const mailboxPersonalAssistantWhere = (ownerUserId: string): Prisma.AgentWhereInput => ({
  agentKind: 'personal_assistant', systemManaged: true, delegationMode: 'act_as_requesting_user',
  deletedAt: null, OR: [{ ownerUserId: null }, { ownerUserId }],
})

export const emailTriggerAgentWhere = (viewer: VisibleAgentWhereInput, agentId: string): Prisma.AgentWhereInput => ({
  AND: [{ id: agentId, organizationId: viewer.organizationId, deletedAt: null },
    { OR: [buildVisibleAgentWhere(viewer), mailboxPersonalAssistantWhere(viewer.userId)] }],
})

/** The account owner explicitly chooses which agents may use this mailbox. */
export const setMailboxAgentAccess = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    connectionId: string
    agentId: string
    grantedByUserId: string
    allowed: boolean
  },
): Promise<void> => prisma.$transaction(async (tx) => {
  // Ownership transfer uses this same lock before clearing the prior grants.
  await tx.$queryRaw`SELECT id FROM mailbox_connections
    WHERE id = ${input.connectionId}::uuid AND organization_id = ${input.organizationId}::uuid FOR UPDATE`
  const connection = await tx.mailboxConnection.findFirst({
    where: { id: input.connectionId, organizationId: input.organizationId },
    select: { ownerUserId: true, teamId: true },
  })
  if (!connection) throw new MailboxConnectionError('connection_not_found', 'That mailbox was not found.')
  if (connection.ownerUserId && connection.ownerUserId !== input.grantedByUserId) {
    throw new MailboxConnectionError('not_permitted', 'Only this mailbox’s owner can change its agent access.')
  }
  if (!input.allowed) {
    await tx.mailboxConnectionAgentAccess.deleteMany({
      where: { agentId: input.agentId, connectionId: input.connectionId, organizationId: input.organizationId },
    })
    return
  }
  const agent = await tx.agent.findFirst({
    select: { id: true },
    where: {
      id: input.agentId, organizationId: input.organizationId, deletedAt: null,
      OR: [{ systemManaged: false }, ...(connection.ownerUserId
        ? [mailboxPersonalAssistantWhere(connection.ownerUserId)] : [])],
    },
  })
  if (!agent) throw new MailboxConnectionError('agent_not_found', 'That agent cannot use this mailbox.')
  await tx.mailboxConnectionAgentAccess.upsert({
    create: {
      agentId: input.agentId, connectionId: input.connectionId,
      grantedByUserId: input.grantedByUserId, organizationId: input.organizationId,
    },
    update: connection.ownerUserId ? { grantedByUserId: input.grantedByUserId } : {},
    where: { connectionId_agentId: { agentId: input.agentId, connectionId: input.connectionId } },
  })
})
