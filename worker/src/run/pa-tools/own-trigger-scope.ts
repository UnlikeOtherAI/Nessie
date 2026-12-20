import { channelInTeamWhere } from '@nessie/db'
import { loadLedgerIdentitySettings } from '@nessie/runtime'
import { isDelegatedSystemDmChannelType } from '@nessie/schemas'
import { captureScheduledLaunchOrigin, TriggerConfigRefusalError } from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import type { ActingMember } from './access.js'
import { actingFaceOf } from './project-operator.js'

export const PRIVATE_TRIGGER_CONVERSATION_REQUIRED =
  'Open your private conversation with Agent Designer or use Automations to manage private triggers.'

const ledgerSigningConfigured = loadLedgerIdentitySettings() !== null

export const captureChatTriggerOrigin = (context: BuiltinToolRuntimeContext, member: ActingMember) => {
  const captured = captureScheduledLaunchOrigin({ actorContext: member.actorContext, ledgerSigningConfigured })
  if (captured.kind === 'no_team') throw new Error('Select an active team before saving the trigger.')
  if (captured.kind === 'no_uoa_identity') {
    throw new Error('Sign in through UnlikeOtherAI SSO before saving the trigger.')
  }
  // A system DM lives in its own project. The trigger belongs to the person's selected team.
  if (isDelegatedSystemDmChannelType(context.channel.systemChannelType)) delete captured.launchOrigin.projectId
  return captured.launchOrigin
}

/** Use the same live audience calculation as reply disclosure. A DM label alone proves nothing. */
export const canManagePrivateTriggersInConversation = (
  context: BuiltinToolRuntimeContext,
  member: ActingMember,
): boolean => context.runContext?.soleReaderUserId === member.userId

export const recordPrivateTriggerReceipt = (context: BuiltinToolRuntimeContext, member: ActingMember): void => {
  context.consumedSources?.assembled().add({ scopeType: 'user', scopeId: member.userId })
}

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
    where: { AND: [channelInTeamWhere(member.teamId, member.userId), {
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
