import type { PhoneCall, PrismaClient } from '@prisma/client'

/** The number's specialist is frozen at inbound admission; otherwise use the member's PA. */
export const assignRegisteredCallerAgent = async (
  prisma: PrismaClient, call: PhoneCall,
): Promise<PhoneCall | null> => {
  if (call.direction !== 'inbound' || call.endedAt || !call.callerSubject
    || call.proofState !== 'registered_caller_id') return null
  if (call.agentId) return call
  const assistant = await prisma.agent.findFirst({ where: {
    organizationId: call.organizationId, agentKind: 'personal_assistant',
    systemManaged: true, deletedAt: null,
  }, orderBy: { createdAt: 'asc' }, select: { id: true } })
  if (!assistant) return null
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
