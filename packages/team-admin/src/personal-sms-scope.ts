import type { Prisma } from '@prisma/client'
import { personalAssistantHomeKey } from '@nessie/schemas'

export const PERSONAL_SMS_REPLY_TOPIC = 'personal.sms.reply'

/** References only: UOA remains the authority for the owner's identity and membership. */
export const personalSmsOwnerHome = async (tx: Pick<Prisma.TransactionClient, 'user' | 'channel'>, input: {
  organizationId: string; teamId: string; ownerSubject: string
}) => {
  const owner = await tx.user.findUnique({ where: { uoaSub: input.ownerSubject }, select: { id: true } })
  return owner ? personalAssistantOwnerHome(tx, { ...input, userId: owner.id }) : null
}

/**
 * A person's existing private Personal Assistant home in one team, with its
 * one bound assistant: where passive personal texts (SMS, iMessage) land.
 * Null when it does not exist; it is never created here.
 */
export const personalAssistantOwnerHome = async (tx: Pick<Prisma.TransactionClient, 'channel'>, input: {
  organizationId: string; teamId: string; userId: string
}) => {
  const home = await tx.channel.findFirst({ where: {
    dmKey: personalAssistantHomeKey(input), organizationId: input.organizationId,
    teamId: input.teamId, systemChannelType: 'personal_assistant', visibility: 'private',
    archivedAt: null, deletedAt: null, members: { some: { userId: input.userId }, every: { userId: input.userId } },
  }, select: { id: true, projectId: true, agentBindings: { where: {
    agent: { organizationId: input.organizationId, agentKind: 'personal_assistant',
      systemManaged: true, deletedAt: null },
  }, select: { agentId: true } } } })
  return home?.agentBindings.length === 1 ? { ...home, ownerUserId: input.userId,
    agentId: home.agentBindings[0]!.agentId } : null
}

export const personalSmsScope = (receipt: {
  senderAdmissionStatus: string | null; senderSubject: string | null; senderTokenVersion: number | null;
  senderAccessScope: string | null; personalOwnerSub: string | null
}, allocation: { personalOwnerSub: string | null; endedAt: Date | null; endpoint: { status: string } }) => {
  if (receipt.senderAdmissionStatus !== 'admitted' || !receipt.senderSubject || receipt.senderTokenVersion === null
    || !receipt.personalOwnerSub || receipt.personalOwnerSub !== allocation.personalOwnerSub
    || allocation.endedAt || allocation.endpoint.status !== 'active') return null
  const scope = receipt.senderSubject === receipt.personalOwnerSub ? 'personal_owner' : 'personal_guest'
  return receipt.senderAccessScope === scope ? scope : null
}
