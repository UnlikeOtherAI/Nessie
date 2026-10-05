import type { ChannelRecord } from '../../../lib/api-client'
import type { PendingStreamMessage } from '../../../facades/threads/thinking'

/** A hint promises delivery only in the one-person, one-agent DM the server steers. */
export const workingComposerAgent = (input: {
  channel: Pick<ChannelRecord, 'type' | 'isGroupDm' | 'systemChannelType'> | null
  users: readonly { id: string }[]
  agents: readonly { id: string; name: string }[]
  currentUserId: string | undefined
  pending: readonly Pick<PendingStreamMessage, 'agentId' | 'rootMessageId'>[]
  rootMessageId: string | null
}): string | null => {
  const agent = input.agents[0]
  if (!agent || input.agents.length !== 1 || input.channel?.type !== 'dm'
    || input.channel.isGroupDm || input.channel.systemChannelType === 'external_agent'
    || input.users.length !== 1 || input.users[0]?.id !== input.currentUserId) return null
  return input.pending.some((run) => run.agentId === agent.id && run.rootMessageId === input.rootMessageId)
    ? agent.name : null
}
