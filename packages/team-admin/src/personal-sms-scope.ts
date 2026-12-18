import type { Prisma } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { personalAssistantHomeKey } from '@nessie/schemas'

/** A personal SMS allocation has its own private assistant reader, including after retirement. */
export const sharedClientsEndpointWhere = {
  smsAllocations: { none: { OR: [
    { number: { smsCapable: false } }, { personalOwnerSub: { not: null }, messagingSharedAt: null },
  ] } },
} satisfies Prisma.CommsEndpointWhereInput

/** Compare the provider's creation instant,
  including a callback received after SMS sharing. Voice ownership is independent. */
export const personalSmsOwnerAt = (allocation: { personalOwnerSub: string | null; messagingSharedAt?: Date | null },
  at: Date): string | null =>
    allocation.messagingSharedAt && at >= allocation.messagingSharedAt ? null : allocation.personalOwnerSub

export const PERSONAL_SMS_REPLY_TOPIC = 'personal.sms.reply'

/** References only: UOA remains the authority for the owner's identity and membership. */
export const personalSmsOwnerHome = async (tx: Pick<Prisma.TransactionClient, 'user' | 'channel'>, input: {
  organizationId: string; teamId: string; ownerSubject: string
}) => {
  const owner = await tx.user.findUnique({ where: { uoaSub: input.ownerSubject }, select: { id: true } })
  if (!owner) return null
  const home = await tx.channel.findFirst({ where: {
    dmKey: personalAssistantHomeKey({ ...input, userId: owner.id }), organizationId: input.organizationId,
    ...channelInTeamWhere(input.teamId, owner.id), systemChannelType: 'personal_assistant', visibility: 'private',
    archivedAt: null, deletedAt: null, members: { some: { userId: owner.id }, every: { userId: owner.id } },
  }, select: { id: true, projectId: true, agentBindings: { where: {
    agent: { organizationId: input.organizationId, agentKind: 'personal_assistant',
      systemManaged: true, deletedAt: null },
  }, select: { agentId: true } } } })
  return home?.agentBindings.length === 1 ? { ...home, ownerUserId: owner.id,
    agentId: home.agentBindings[0]!.agentId } : null
}

export const personalSmsScope = (receipt: {
  senderAdmissionStatus: string | null; senderSubject: string | null; senderTokenVersion: number | null;
  senderAccessScope: string | null; personalOwnerSub: string | null
}, allocation: { personalOwnerSub: string | null; messagingSharedAt?: Date | null; endedAt: Date | null;
  endpoint: { status: string } }) => {
  if (receipt.senderAdmissionStatus !== 'admitted' || !receipt.senderSubject || receipt.senderTokenVersion === null
    || !receipt.personalOwnerSub || receipt.personalOwnerSub !== allocation.personalOwnerSub
    || allocation.messagingSharedAt || allocation.endedAt || allocation.endpoint.status !== 'active') return null
  const scope = receipt.senderSubject === receipt.personalOwnerSub ? 'personal_owner' : 'personal_guest'
  return receipt.senderAccessScope === scope ? scope : null
}
