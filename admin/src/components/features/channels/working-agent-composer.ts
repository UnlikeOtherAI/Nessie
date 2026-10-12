import type { ChannelRecord } from '../../../lib/api-client'
import type { PendingStreamMessage } from '../../../facades/threads/thinking'

type SteeringRoom<A extends { id: string; name: string }> = {
  channel: Pick<ChannelRecord, 'type' | 'isGroupDm' | 'systemChannelType'> | null
  users: readonly { id: string }[]
  agents: readonly A[]
  currentUserId: string | undefined
}

/** The one agent of the one-person, one-agent DM the server steers, or null. */
const steeredAgent = <A extends { id: string; name: string }>(input: SteeringRoom<A>): A | null => {
  const agent = input.agents[0]
  if (!agent || input.agents.length !== 1 || input.channel?.type !== 'dm'
    || input.channel.isGroupDm || input.channel.systemChannelType === 'external_agent'
    || input.users.length !== 1 || input.users[0]?.id !== input.currentUserId) return null
  return agent
}

/** A hint promises delivery only in the one-person, one-agent DM the server steers. */
export const workingComposerAgent = (input: SteeringRoom<{ id: string; name: string }> & {
  pending: readonly Pick<PendingStreamMessage, 'agentId' | 'rootMessageId'>[]
  rootMessageId: string | null
}): string | null => {
  const agent = steeredAgent(input)
  if (!agent) return null
  return input.pending.some((run) => run.agentId === agent.id && run.rootMessageId === input.rootMessageId)
    ? agent.name : null
}

/**
 * The agent a top-level message reaches while this run works — the server
 * hands only main-chat runs a waiting message (`packages/db/src/thread-steering.ts`).
 */
export const steerableRunAgent = <A extends { id: string; name: string }>(
  input: SteeringRoom<A>,
  run: Pick<PendingStreamMessage, 'agentId' | 'rootMessageId'>,
): A | null => {
  const agent = steeredAgent(input)
  return agent && run.agentId === agent.id && run.rootMessageId === null ? agent : null
}
