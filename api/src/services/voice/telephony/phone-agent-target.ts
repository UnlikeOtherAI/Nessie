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
