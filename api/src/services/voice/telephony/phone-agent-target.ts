import type { PhoneCall, PrismaClient } from '@prisma/client'
import { personalAssistantHomeKey } from '@nessie/schemas'

/** Freeze the number owner's authority separately from its chosen responder.
 * A verified teammate may reach a personal assistant, but has only the
 * personal_guest scope. Only the owner's verified number gets owner scope.
 */
export const assignRegisteredCallerAgent = async (
  prisma: PrismaClient, call: PhoneCall,
): Promise<PhoneCall | null> => {
  if (call.direction !== 'inbound' || call.endedAt || !call.callerSubject
    || call.proofState !== 'registered_caller_id') return null
  const allocation = await prisma.smsAllocation.findFirst({ where: {
    id: call.allocationId, endedAt: null,
    endpoint: { organizationId: call.organizationId, teamId: call.teamId, status: 'active' },
  }, select: { personalOwnerSub: true } })
  if (!allocation) return null
  const ownerSubject = allocation.personalOwnerSub
  const accessScope = ownerSubject
    ? ownerSubject === call.callerSubject ? 'personal_owner' : 'personal_guest'
    : 'team_member'
  if (!ownerSubject && !call.agentId) return null
  const member = ownerSubject && !call.agentId ? await prisma.user.findUnique({ where: {
    uoaSub: ownerSubject,
  },
    select: { id: true, organizationMembers: { where: {
      organizationId: call.organizationId, deactivatedAt: null,
    }, select: { id: true }, take: 1 } } }) : null
  if (ownerSubject && !call.agentId && !member?.organizationMembers.length) return null
  let assistantId: string | null = null
  if (member) {
    // The owner's PA is pinned to their private home in this selected team.
    const home = await prisma.channel.findUnique({ where: { dmKey: personalAssistantHomeKey({
      organizationId: call.organizationId, teamId: call.teamId, userId: member.id,
    }) }, select: { id: true, organizationId: true, type: true, systemChannelType: true,
      deletedAt: true, members: { where: { userId: member.id }, select: { id: true }, take: 1 },
      agentBindings: { select: { agent: { select: { id: true, organizationId: true,
        agentKind: true, systemManaged: true, deletedAt: true } } }, take: 2 } } })
    const assistant = home?.agentBindings[0]?.agent
    if (!home || home.organizationId !== call.organizationId || home.deletedAt
      || home.type !== 'dm' || home.systemChannelType !== 'personal_assistant'
      || home.members.length !== 1 || home.agentBindings.length !== 1 || !assistant
      || assistant.organizationId !== call.organizationId || assistant.deletedAt
      || assistant.agentKind !== 'personal_assistant' || !assistant.systemManaged) return null
    const thread = await prisma.thread.findFirst({ where: { channelId: home.id, agentId: null },
      orderBy: { createdAt: 'asc' }, select: { id: true } })
    if (!thread) return null
    assistantId = assistant.id
  }
  await prisma.phoneCall.updateMany({ where: {
    id: call.id, organizationId: call.organizationId, teamId: call.teamId,
    allocationId: call.allocationId, direction: 'inbound',
    providerCallSid: call.providerCallSid, callerSubject: call.callerSubject,
    proofState: 'registered_caller_id', endedAt: null, agentId: call.agentId,
    callerAccessScope: null,
  }, data: { callerAccessScope: accessScope, ...(assistantId ? { agentId: assistantId } : {}) } })
  const selected = await prisma.phoneCall.findUnique({ where: { id: call.id } })
  return selected?.callerSubject === call.callerSubject
    && selected.callerAccessScope === accessScope
    && selected.agentId === (call.agentId ?? assistantId)
    && selected.proofState === 'registered_caller_id' && !selected.endedAt
    ? selected : null
}
