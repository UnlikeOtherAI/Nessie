import type { AgentRecord, UserRecord } from '../../lib/api-client'
import { selectAddressableAgents } from '../../lib/channel-compose-recipients'

/**
 * New chat (docs/plans/2026-11-17-family-teams/mockups/h-new-chat.html): pick
 * people, add helpers, name it if you like. One person or one helper opens the
 * existing one-to-one conversation (`POST /api/v1/messaging/channels/conversations`);
 * several make a group chat, an ordinary closed room in the family's own
 * project (`POST /api/v1/messaging/channels`, then its members and helpers).
 */

export type NewChatSelection = { userIds: string[]; agentIds: string[]; name: string }

export type NewChatPlan =
  | { kind: 'empty' }
  | { kind: 'one-to-one'; userId?: string; agentId?: string }
  | { kind: 'group'; userIds: string[]; agentIds: string[]; topic: string | null }
  /** A helper that only ever chats one to one (each person's Nessie) was picked with others. */
  | { kind: 'one-to-one-only'; agentId: string }

export const planNewChat = (
  selection: NewChatSelection,
  oneToOneOnly: (agentId: string) => boolean,
): NewChatPlan => {
  const userIds = [...new Set(selection.userIds)]
  const agentIds = [...new Set(selection.agentIds)]
  const total = userIds.length + agentIds.length
  if (total === 0) return { kind: 'empty' }
  if (total === 1) return userIds[0] ? { kind: 'one-to-one', userId: userIds[0] } : { kind: 'one-to-one', agentId: agentIds[0]! }
  const alone = agentIds.find(oneToOneOnly)
  if (alone) return { kind: 'one-to-one-only', agentId: alone }
  return { kind: 'group', agentIds, topic: selection.name.trim() || null, userIds }
}

/**
 * A helper this person can only chat with one to one: one that opens a home of
 * its own with each person and never joins a group, and, for anybody but a
 * parent, every helper, because placing one among several people is a parent's
 * to do (`POST /api/v1/messaging/channels/conversations`).
 */
export const chatsOneToOneOnly = (
  agent: Pick<AgentRecord, 'dmAddressable' | 'systemManaged'>,
  viewer: { parent: boolean },
): boolean => agent.dmAddressable === true || agent.systemManaged === true || !viewer.parent

/**
 * Who New chat offers. People: everyone else in the family who still is. Helpers: the ones
 * the person may already address (`selectAddressableAgents`, the rule
 * `POST /api/v1/messaging/channels/conversations` applies): every helper for a parent, and
 * for everybody their own Nessie and the helpers opened to the family
 * (`memberConversations`), which a child is listed only when a parent allowed them.
 *
 * SEAM (Member rules, `family/w2-rules`): the people and helpers a supervised
 * member (a child) may add are narrowed here and nowhere else — family members
 * only, and the helpers a parent gave them ("agents a member may use").
 */
export const newChatChoices = (input: {
  agents: readonly AgentRecord[]
  meUserId: string
  parent: boolean
  users: readonly UserRecord[]
}): { helpers: AgentRecord[]; people: UserRecord[] } => ({
  // The app's own work agents (the Agent Designer, the CFO) are not family
  // helpers; the family's are its Nessie and the helpers it hired.
  helpers: selectAddressableAgents([...input.agents], { isAdmin: input.parent })
    .filter((agent) => agent.agentKind === 'personal_assistant' || agent.systemManaged !== true),
  people: input.users.filter((user) => user.id !== input.meUserId && !user.deactivatedAt),
})

/**
 * The address that opens New chat with people or a helper already chosen,
 * for any family screen ("Message Dad" on a person, "Chat" on a helper).
 */
export const familyNewChatPath = (chosen: { userIds?: string[]; agentIds?: string[] } = {}): string => {
  const search = new URLSearchParams()
  for (const id of chosen.userIds ?? []) search.append('person', id)
  for (const id of chosen.agentIds ?? []) search.append('helper', id)
  const query = search.toString()
  return `/family/chat/new${query ? `?${query}` : ''}`
}

/** The family page New chat was opened from (`state.returnTo`), to close back to. */
export const newChatReturnPath = (state: unknown): string | null => {
  const returnTo = (state as { returnTo?: unknown } | null)?.returnTo
  return typeof returnTo === 'string' && returnTo.startsWith('/family') && !returnTo.startsWith('/family/chat/new')
    ? returnTo : null
}

/** The people and helpers a New chat address arrived with. */
export const readNewChatChoice = (search: URLSearchParams): { userIds: string[]; agentIds: string[] } => ({
  agentIds: search.getAll('helper'),
  userIds: search.getAll('person'),
})

/** A group chat's address: unique, never shown in the family, since its name is its topic. */
export const newGroupChatLabel = (random: () => number = Math.random): string =>
  `chat-${Math.floor(random() * 36 ** 8).toString(36).padStart(8, '0')}`
