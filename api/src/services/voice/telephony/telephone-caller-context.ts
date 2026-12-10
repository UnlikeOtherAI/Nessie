import type { PhoneCall, PrismaClient } from '@prisma/client'
import { personalSmsOwnerHome } from '@nessie/team-admin'
import { loadVoiceSeedTurns } from '../voice-context.js'

export type TelephoneCallerContext = {
  viewerUserId: string | null
  threadId: string | null
  history: Array<{ role: 'user' | 'assistant'; text: string }>
}

/** Resolve a real conversation only for the admitted member who can read it.
 * A personal guest and an outbound recipient never inherit the owner's DM.
 */
export const resolveTelephoneCallerScope = async (
  prisma: PrismaClient, call: PhoneCall,
): Promise<Pick<TelephoneCallerContext, 'viewerUserId' | 'threadId'>> => {
  const empty = { viewerUserId: null, threadId: null }
  if (call.direction !== 'inbound' || !call.callerSubject || !call.agentId
    || !['personal_owner', 'team_member'].includes(call.callerAccessScope ?? '')) return empty
  const link = await prisma.productAccountLink.findFirst({ where: {
    organizationId: call.organizationId, productSlug: 'nessie', status: 'linked',
    uoaSub: call.callerSubject, uoaTokenVersion: call.callerTokenVersion,
  }, select: { userId: true } })
  if (!link) return empty
  let threadId: string | null = null
  if (call.callerAccessScope === 'personal_owner') {
    const allocation = await prisma.smsAllocation.findUnique({ where: { id: call.allocationId },
      select: { personalOwnerSub: true } })
    if (allocation?.personalOwnerSub !== call.callerSubject) return empty
    const home = await personalSmsOwnerHome(prisma, { organizationId: call.organizationId,
      teamId: call.teamId, ownerSubject: call.callerSubject })
    if (home?.ownerUserId === link.userId && home.agentId === call.agentId) {
      const thread = await prisma.thread.findFirst({ where: { channelId: home.id,
        agentId: call.agentId, startedByUserId: link.userId },
      orderBy: { updatedAt: 'desc' }, select: { id: true } })
      threadId = thread?.id ?? null
    }
  }
  if (!threadId) {
    const thread = await prisma.thread.findFirst({ where: { agentId: call.agentId,
      startedByUserId: link.userId, channel: { organizationId: call.organizationId,
        teamId: call.teamId, visibility: 'private', archivedAt: null, deletedAt: null,
        members: { some: { userId: link.userId }, every: { userId: link.userId } } } },
    orderBy: { updatedAt: 'desc' }, select: { id: true } })
    threadId = thread?.id ?? null
  }
  return { viewerUserId: link.userId, threadId }
}

export const loadTelephoneCallerContext = async (
  prisma: PrismaClient, call: PhoneCall,
): Promise<TelephoneCallerContext> => {
  const scope = await resolveTelephoneCallerScope(prisma, call)
  if (!scope.threadId || !scope.viewerUserId) return { ...scope, history: [] }
  const turns = await loadVoiceSeedTurns(prisma, { organizationId: call.organizationId,
    threadId: scope.threadId, viewerUserId: scope.viewerUserId })
  return { ...scope, history: turns.map(turn => ({ role: turn.role === 'model' ? 'assistant' : 'user', text: turn.text })) }
}
