import { findTeamMainChat } from '@nessie/schemas'
import type { AgentRecord, ChannelRecord, UserRecord } from '../../lib/api-client'

/**
 * The family's chats, as one list (docs/plans/2026-11-17-family-teams/mockups/b-chat.html).
 *
 * A chat is an existing conversation: the family chat is the team's main room
 * (`findTeamMainChat`), a group chat is any other room or group conversation
 * the person is in, and a one-to-one chat is a direct message with a person
 * or with a helper. Nothing here reads a name to decide what a row is.
 */

export type FamilyChatKind = 'family' | 'group' | 'person' | 'helper'

export type FamilyChat = {
  channel: ChannelRecord
  kind: FamilyChatKind
  /** The other people in it, for its pictures and its default name. */
  people: UserRecord[]
  /** The helpers in it. */
  helpers: AgentRecord[]
  /** The person's own assistant's chat: drawn as the family's Nessie. */
  personalAssistant: boolean
  unreadCount: number
  /** When it last moved: its newest message, or when it was made. */
  lastActivityAt: string
}

/**
 * Rooms and conversations that belong to another surface are not chats, and
 * neither are the homes of the app's own work agents (the Agent Designer, the
 * CFO, a connected product's assistant): every system conversation but the
 * person's own assistant's.
 */
const isChat = (channel: ChannelRecord): boolean =>
  !channel.archivedAt
  && !channel.dashboardId
  && channel.scope !== 'clients'
  && (!channel.systemChannelType || channel.systemChannelType === 'personal_assistant')
  && (channel.type === 'dm' || channel.viewerIsMember)

const kindOf = (
  channel: ChannelRecord,
  mainChatId: string | null,
  helpers: AgentRecord[],
): FamilyChatKind => {
  if (channel.id === mainChatId) return 'family'
  if (channel.type === 'standard' || channel.isGroupDm) return 'group'
  if (channel.systemChannelType || helpers.length > 0) return 'helper'
  return channel.dmUserId ? 'person' : 'group'
}

const activityOf = (channel: ChannelRecord): string => channel.lastMessageAt ?? channel.createdAt

export const buildFamilyChats = (input: {
  agents: readonly AgentRecord[]
  channels: readonly ChannelRecord[]
  meUserId: string
  personalAssistantChannelId: string | null
  users: readonly UserRecord[]
}): FamilyChat[] => {
  const main = findTeamMainChat(input.channels)
  const chats = input.channels.filter(isChat).map((channel): FamilyChat => {
    const helpers = input.agents.filter((agent) => agent.channelIds.includes(channel.id))
    const others = channel.type === 'dm' && channel.dmUserId
      ? input.users.filter((user) => user.id === channel.dmUserId)
      : input.users.filter((user) => user.id !== input.meUserId && user.channelIds.includes(channel.id))
    return {
      channel,
      helpers,
      kind: kindOf(channel, main?.id ?? null, helpers),
      lastActivityAt: activityOf(channel),
      people: others,
      personalAssistant: channel.id === input.personalAssistantChannelId
        || channel.systemChannelType === 'personal_assistant',
      unreadCount: channel.unreadCount ?? 0,
    }
  })
  return orderFamilyChats(chats)
}

/** The family chat first, then every other chat, newest first. */
export const orderFamilyChats = (chats: readonly FamilyChat[]): FamilyChat[] => [...chats].sort((a, b) => {
  if (a.kind === 'family' || b.kind === 'family') return a.kind === 'family' ? -1 : 1
  return Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt) || a.channel.id.localeCompare(b.channel.id)
})

const firstName = (user: UserRecord, unknown: string): string =>
  user.displayName?.trim().split(/\s+/)[0] || unknown

/**
 * What a chat is called. A name the family gave it is the room's topic, which
 * is free text in any language (a room's label is its address, lowercase
 * ASCII); a chat nobody named is called by who is in it.
 */
export const familyChatName = (chat: FamilyChat, words: {
  familyChat: string
  nessie: string
  someone: string
  you: string
  listSeparator: string
}): string => {
  const given = chat.channel.topic?.trim()
  if (chat.kind === 'family') return given || words.familyChat
  if (chat.personalAssistant) return words.nessie
  if (chat.kind === 'person') return chat.people[0]?.displayName?.trim() || chat.channel.label
  if (chat.kind === 'helper') return chat.helpers[0]?.name ?? chat.channel.label
  if (given) return given
  const names = [
    ...chat.people.map((user) => firstName(user, words.someone)),
    ...chat.helpers.map((agent) => agent.name),
  ]
  return names.length > 0 ? names.join(words.listSeparator) : words.you
}

/** The chat the family chat list puts first, when the person is in it. */
export const familyChatOf = (chats: readonly FamilyChat[]): FamilyChat | null =>
  chats.find((chat) => chat.kind === 'family') ?? null
