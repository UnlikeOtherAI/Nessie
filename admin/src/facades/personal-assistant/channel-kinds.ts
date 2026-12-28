import type { ChannelRecord } from '../../lib/api-client'

// The channel-kind predicates live apart from the facade's react-query hooks
// so a caller that only needs to ask what a channel IS — the sidebar's DM
// derivation, for one — does not pull the query client in behind it. One
// definition; `hooks` re-exports them for the existing call sites.
export const isPersonalAssistantChannel = (channel?: Pick<ChannelRecord, 'systemChannelType'> | null): boolean =>
  channel?.systemChannelType === 'personal_assistant'

// External agents (e.g. DeepSignal) are a peer of the Personal Assistant: a
// per-user private DM channel proxied to an external product over MCP, keyed
// by `systemChannelType` the same way the PA channel is. New external agents
// are a data change on the backend, not a UI code fork — this predicate stays
// generic across all of them.
export const isExternalAgentChannel = (channel?: Pick<ChannelRecord, 'systemChannelType'> | null): boolean =>
  channel?.systemChannelType === 'external_agent'

// A global agent (the Agent Designer, ...) lives in a per-user private DM of
// its own, keyed by `systemChannelType` exactly as the two above are. New
// global agents are a backend blueprint entry, not a UI code fork.
export const isGlobalAgentChannel = (channel?: Pick<ChannelRecord, 'systemChannelType'> | null): boolean =>
  channel?.systemChannelType === 'system_agent'

// A person's direct message with Nessie Support, which exists only once they
// have sent a report (docs/standards/nessie-support.md). Nessie's own support
// team answers in it; no agent runs there.
export const isNessieSupportChannel = (channel?: Pick<ChannelRecord, 'systemChannelType'> | null): boolean =>
  channel?.systemChannelType === 'nessie_support'

export const isUserDmChannel = (
  channel?: Pick<ChannelRecord, 'dmUserId' | 'systemChannelType' | 'type'> | null,
): boolean =>
  channel?.type === 'dm'
  && !isPersonalAssistantChannel(channel)
  && !isExternalAgentChannel(channel)
  && !isGlobalAgentChannel(channel)
  && !isNessieSupportChannel(channel)
  && Boolean(channel.dmUserId)

/** A single agent can also be present in a group, dashboard or shared room. */
export const isDirectAgentDm = (channel: ChannelRecord | null): boolean =>
  channel?.type === 'dm' && !channel.isGroupDm && !channel.dmUserId && !channel.systemChannelType
  && !channel.dashboardId && channel.viewerIsMember !== false
