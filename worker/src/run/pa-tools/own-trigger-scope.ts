import { channelInTeamWhere } from '@nessie/db'
import { TriggerConfigRefusalError } from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import type { ActingMember } from './access.js'
import { actingFaceOf } from './project-operator.js'

/** A direct conversation lends only this agent's triggers, inside the selected team. */
export const assertOwnTriggerScope = async (
  context: BuiltinToolRuntimeContext,
  member: ActingMember,
  agentId: string,
  target?: { targetChannelId?: string | null; targetThreadId?: string | null },
  requireLiveTarget = true,
): Promise<void> => {
  if (actingFaceOf(context) !== 'project_operator' || !context.channel.dmKey) return
  if (agentId !== context.agentId) {
    throw new TriggerConfigRefusalError([{ path: 'agentId', reason: 'in this conversation you may manage only your own triggers' }])
  }
  if (!target) return
  const thread = target.targetThreadId
    ? await context.prisma.thread.findUnique({ where: { id: target.targetThreadId }, select: { channelId: true } })
    : null
  const channelId = target.targetThreadId ? thread?.channelId : target.targetChannelId
  const channel = channelId ? await context.prisma.channel.findFirst({
    where: { AND: [channelInTeamWhere(member.teamId), {
      id: channelId, organizationId: member.organizationId,
      ...(requireLiveTarget ? { archivedAt: null, deletedAt: null } : {}),
    }] },
    select: { id: true },
  }) : null
  const bound = channel && requireLiveTarget ? await context.prisma.agentBinding.count({
    where: { agentId, channelId: channel.id },
  }) : channel ? 1 : 0
  if (!bound) {
    throw new TriggerConfigRefusalError([{
      path: target.targetThreadId ? 'targetThreadId' : 'targetChannelId',
      reason: 'name a live channel in the selected team that you are bound to',
    }])
  }
}
