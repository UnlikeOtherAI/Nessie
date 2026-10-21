import type { PhoneCall, PrismaClient } from '@prisma/client'
import { personalAssistantHomeKey } from '@nessie/schemas'

/** The number's specialist is frozen at inbound admission; otherwise use the member's PA. */
export const assignRegisteredCallerAgent = async (
  prisma: PrismaClient, call: PhoneCall,
): Promise<PhoneCall | null> => {
  if (call.direction !== 'inbound' || call.endedAt || !call.callerSubject
    || call.proofState !== 'registered_caller_id') return null
  if (call.agentId) return call
  const member = await prisma.user.findUnique({ where: { uoaSub: call.callerSubject },
    select: { id: true, organizationMembers: { where: {
      organizationId: call.organizationId, deactivatedAt: null,
    }, select: { id: true }, take: 1 } } })
  if (!member?.organizationMembers.length) return null
  // Every person's PA has a separate private home for each selected team.
  // An arbitrary organisation PA row is not enough to find that context.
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
  await prisma.phoneCall.updateMany({ where: {
    id: call.id, organizationId: call.organizationId, teamId: call.teamId,
    allocationId: call.allocationId, direction: 'inbound',
    providerCallSid: call.providerCallSid, callerSubject: call.callerSubject,
    proofState: 'registered_caller_id', endedAt: null, agentId: null,
  }, data: { agentId: assistant.id } })
  const selected = await prisma.phoneCall.findUnique({ where: { id: call.id } })
  return selected?.callerSubject === call.callerSubject
    && selected.proofState === 'registered_caller_id' && !selected.endedAt
    ? selected : null
}

/** Freeze the external route on this call. The SMS channel's automatic responder
 * is the fallback when the number has no voice specialist; draft/on-request
 * routes stay in Clients for a person. This never gives the caller member access.
 */
export const assignExternalCallerAgent = async (
  prisma: PrismaClient, call: PhoneCall,
): Promise<PhoneCall | null> => {
  if (call.direction !== 'inbound' || call.endedAt || call.callerSubject
    || call.proofState !== 'unstarted') return null
  let agentId = call.agentId
  if (!agentId) {
    const allocation = await prisma.smsAllocation.findFirst({ where: {
      id: call.allocationId, endedAt: null,
      endpoint: { organizationId: call.organizationId, teamId: call.teamId, status: 'active' },
    }, select: { endpointId: true } })
    if (allocation) {
      const responder = await prisma.commsEndpointAgentAccess.findFirst({ where: {
        endpointId: allocation.endpointId, organizationId: call.organizationId, mode: 'auto',
        agent: { organizationId: call.organizationId, teamId: call.teamId,
          agentKind: 'shared', deletedAt: null, executionMode: { not: 'external_mcp' } },
      }, select: { agentId: true } })
      agentId = responder?.agentId ?? null
    }
  }
  await prisma.phoneCall.updateMany({ where: {
    id: call.id, organizationId: call.organizationId, teamId: call.teamId,
    allocationId: call.allocationId, direction: 'inbound',
    providerCallSid: call.providerCallSid, callerSubject: null,
    proofState: 'unstarted', endedAt: null, agentId: call.agentId,
  }, data: { proofState: 'external', ...(agentId ? { agentId } : {}) } })
  const selected = await prisma.phoneCall.findUnique({ where: { id: call.id } })
  return selected?.proofState === 'external' && !selected.callerSubject && !selected.endedAt
    ? selected : null
}
