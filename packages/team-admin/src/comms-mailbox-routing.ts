import type { Prisma } from '@prisma/client'

import { COMMS_RESPONDER_MODES, findChannelResponder } from './comms-channel-responder.js'

/**
 * A server-forwarded copy stays readable, but the same responder answers from
 * the explicitly addressed channel. To/Cc and enrolled channel roles are
 * structural routing facts; mailbox sweep order never chooses the sender.
 * Bcc/alias delivery remains eligible when no other channel of this responder
 * is explicitly addressed.
 */
export const isCommsMailboxForwardedCopy = async (
  tx: Prisma.TransactionClient,
  endpoint: { id: string; organizationId: string; teamId: string; address: string },
  message: { to: string[]; cc: string[] },
): Promise<boolean> => {
  const recipients = [...new Set([...message.to, ...message.cc].map((address) => address.toLowerCase()))]
  if (recipients.includes(endpoint.address.toLowerCase()) || recipients.length === 0) return false
  const responder = await findChannelResponder(tx, endpoint.id)
  if (!responder) return false
  return (await tx.commsEndpointAgentAccess.count({ where: {
    organizationId: endpoint.organizationId, agentId: responder.agentId, mode: { in: [...COMMS_RESPONDER_MODES] },
    endpoint: { id: { not: endpoint.id }, provider: 'email', organizationId: endpoint.organizationId,
      teamId: endpoint.teamId, status: { not: 'disconnected' },
      mailboxConnection: { teamId: endpoint.teamId, status: 'active' },
      OR: recipients.map((address) => ({ address: { equals: address, mode: 'insensitive' as const } })),
    },
  } })) > 0
}
