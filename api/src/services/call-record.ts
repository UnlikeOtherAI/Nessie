import type { Prisma } from '@prisma/client'
import { externalAgentProductSlugOf, isGroupDmKey, parseChannelId, parsePrivateAgentHomeKey,
  parseSharedAgentDmKey, parseSystemHomeKey, parseUserId } from '@nessie/schemas'
import type { CallRecord } from '../contracts/team.js'

export const callRecordInclude = {
  channel: { select: { label: true, organizationId: true, type: true, dmKey: true,
    systemChannelType: true, dashboardId: true, organization: { select: { externalOrgId: true } } } },
  invites: { orderBy: { userId: 'asc' } },
  participants: { orderBy: { joinedAt: 'asc' } },
} satisfies Prisma.CallInclude
export type CallRecordRow = Prisma.CallGetPayload<{ include: typeof callRecordInclude }>
export type CallPresentationSource = CallRecordRow['channel']
type CallFacts = Omit<CallRecordRow, 'channel'> & {
  channel: Pick<CallPresentationSource, 'label'> & Partial<Omit<CallPresentationSource, 'label'>>
}

/** A copied human DM label is never a committed bound-person presentation. */
export const callChannelDisplayName = (channel: CallFacts['channel']): string => {
  if (channel.organization?.externalOrgId === undefined) return 'Call'
  if (channel.organization.externalOrgId === null) return channel.label
  const key = channel.dmKey
  const agentHome = parsePrivateAgentHomeKey(key) || parseSharedAgentDmKey(key)
    || externalAgentProductSlugOf(key) || parseSystemHomeKey(key)
  return channel.type === 'dm' && !channel.systemChannelType && !channel.dashboardId && !agentHome
    ? isGroupDmKey(key) ? 'Group' : 'Direct Message'
    : channel.label
}

/** Product facts and stable human references only; no User profile join or I/O. */
export const mapCallRecord = (call: CallFacts): CallRecord => ({
  id: call.id, channelId: parseChannelId(call.channelId), channelName: callChannelDisplayName(call.channel),
  roomId: call.roomId, provider: call.provider as CallRecord['provider'], meetingUri: call.meetingUri,
  status: call.status as CallRecord['status'], startedById: parseUserId(call.startedById), startedByDisplayName: null,
  startedAt: call.startedAt.toISOString(), ringExpiresAt: call.ringExpiresAt?.toISOString() ?? null,
  endedAt: call.endedAt?.toISOString() ?? null, revision: call.revision,
  participants: call.participants.map(participant => ({ userId: parseUserId(participant.userId), displayName: null,
    joinedAt: participant.joinedAt.toISOString(), leftAt: participant.leftAt?.toISOString() ?? null })),
  invites: call.invites.map(invite => ({ userId: parseUserId(invite.userId), displayName: null,
    state: invite.state as CallRecord['invites'][number]['state'], respondedAt: invite.respondedAt?.toISOString() ?? null })),
})
