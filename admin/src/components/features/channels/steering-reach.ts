import type { ChannelRecord, ThreadMessageRecord } from '../../../lib/api-client'
import type { PendingStreamMessage } from '../../../facades/threads/thinking'

// Who a message reaches while an agent works, from the person's side
// (docs/standards/tech-and-run-budgets.md → "A message reaches a working run").
// Every rule is structural — which room, which exchange, whose run — and the
// one fact about the run is the server's stored `steeringRequesterUserId`,
// compared with the viewer; nothing here reads what a message says.

type Named = { id: string; name: string }

type SteeringRoom<A extends Named> = {
  channel: Pick<ChannelRecord, 'type' | 'isGroupDm' | 'systemChannelType'> | null
  users: readonly { id: string }[]
  agents: readonly A[]
  currentUserId: string | undefined
}

type SteeringRun = Pick<PendingStreamMessage, 'agentId' | 'rootMessageId' | 'steeringRequesterUserId'>

/**
 * `next_step`: the run answering this exchange takes the message at its next
 * step. `after_finish`: a one-on-one room's agent is working on another
 * exchange and reads the message once that run ends; `runRoot` is where it is
 * answering (null for the main chat).
 */
export type SteeringReach<A extends Named = Named> =
  | { agent: A; reach: 'next_step' }
  | { agent: A; reach: 'after_finish'; runRoot: string | null }

/**
 * The agent of a one-on-one room — one person, the viewer, and one agent — or
 * null. The client's reading of the orchestrator's `isOneOnOneAgentRoom`: an
 * external agent's DM is proxied to its own product and never steered.
 */
const oneOnOneAgent = <A extends Named>(room: SteeringRoom<A>): A | null => {
  const agent = room.agents[0]
  if (!agent || room.agents.length !== 1 || room.channel?.type !== 'dm'
    || room.channel.isGroupDm || room.channel.systemChannelType === 'external_agent'
    || room.users.length !== 1 || room.users[0]?.id !== room.currentUserId) return null
  return agent
}

/**
 * What a message typed into the composer of one exchange — the main chat
 * (`rootMessageId` null) or one reply thread — does to a live run.
 *
 * - `next_step` when a live run of a room agent was started by the viewer
 *   (`steeringRequesterUserId`) and answers this exchange, in a room the server
 *   steers for it: any room for a reply thread, a one-on-one room for the main
 *   chat;
 * - `after_finish` only in a one-on-one room, where every message is the
 *   agent's, while the viewer's run of it answers another exchange;
 * - null everywhere else. In a shared room whether a message reaches an agent
 *   at all is the engagement model's decision, which a client never predicts.
 */
export const steeringReach = <A extends Named>(input: SteeringRoom<A> & {
  pending: readonly SteeringRun[]
  rootMessageId: string | null
}): SteeringReach<A> | null => {
  if (!input.currentUserId) return null
  const viewerRuns = input.pending.filter((run) => run.steeringRequesterUserId === input.currentUserId)
  const soleAgent = oneOnOneAgent(input)
  if (input.rootMessageId !== null || soleAgent) {
    for (const run of viewerRuns) {
      if (run.rootMessageId !== input.rootMessageId) continue
      const agent = input.agents.find((candidate) => candidate.id === run.agentId)
      if (agent) return { agent, reach: 'next_step' }
    }
  }
  if (!soleAgent) return null
  const elsewhere = viewerRuns.find((run) => run.agentId === soleAgent.id)
  return elsewhere ? { agent: soleAgent, reach: 'after_finish', runRoot: elsewhere.rootMessageId } : null
}

/**
 * The thought-process composer's own rule: the viewer is the run's stored
 * requester and the run is still working, in any room. A thought steer is
 * addressed to that run, so it has no exchange to test.
 */
export const steersFromThoughtProcess = (
  run: Pick<PendingStreamMessage, 'steeringRequesterUserId'>,
  currentUserId: string | undefined,
  streaming: boolean,
): boolean => streaming && Boolean(currentUserId) && run.steeringRequesterUserId === currentUserId

/**
 * A room somebody besides the viewer can open — anything but a DM whose only
 * person is the viewer — so a run's thought process there is not theirs alone.
 */
export const isSharedRoom = (room: Pick<SteeringRoom<Named>, 'channel' | 'users' | 'currentUserId'>): boolean =>
  room.channel?.type !== 'dm' || room.users.some((user) => user.id !== room.currentUserId)

const WORKING_MARKER = '👀'

/**
 * Which message carries the quiet "reads this at its next step" / "will see
 * this after it finishes" line: the exchange's newest message, when the viewer
 * wrote it and the working agent has not put its 👀 on it. The marker is the
 * state from then on, and an answered message is no longer the newest.
 * `messages` is the exchange in order — the main chat's top-level rows, or a
 * reply thread's root and replies.
 */
export const steeringSubLineMessage = (input: {
  currentUserId: string | undefined
  messages: readonly ThreadMessageRecord[]
  reach: SteeringReach | null
}): { messageId: string; reach: SteeringReach } | null => {
  const { currentUserId, reach } = input
  if (!reach || !currentUserId) return null
  let newest: ThreadMessageRecord | undefined
  for (let index = input.messages.length - 1; index >= 0 && !newest; index -= 1) {
    const message = input.messages[index]
    if (message && !message.deletedAt) newest = message
  }
  if (!newest || newest.role !== 'user' || newest.userId !== currentUserId) return null
  const marked = (newest.reactions ?? []).some((reaction) =>
    reaction.emoji === WORKING_MARKER && reaction.agentId === reach.agent.id)
  return marked ? null : { messageId: newest.id, reach }
}
