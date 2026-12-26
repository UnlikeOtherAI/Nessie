import type { AgentRecord, ChannelRecord } from '../../../lib/api-client'

/**
 * The conversations a receiver agent can be handed a batch job in: ones the
 * job's owner is a member of and the agent is in. The server accepts no other
 * (`validateTaskSetReceiver`), so the picker offers no other.
 */
export const receiverChannels = (
  channels: readonly ChannelRecord[] | undefined, agent: Pick<AgentRecord, 'channelIds'> | undefined,
): ChannelRecord[] => (channels ?? []).filter((channel) =>
  channel.viewerIsMember && Boolean(agent?.channelIds.includes(channel.id)))
