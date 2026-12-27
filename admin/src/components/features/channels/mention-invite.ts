import type { ChannelRecord, UserRecord } from '../../../lib/api-client'
import type { collectMentionRanges } from '../../../lib/markdown-editor'
import type { Recipient } from '../../../lib/channel-compose-recipients'
import type { AgentMention } from '@nessie/schemas'

export const mentionableUsers = (users: UserRecord[]): UserRecord[] =>
  users.filter(user => !user.deactivatedAt)

export const channelMayAskToInvite = (channel: ChannelRecord | null): channel is ChannelRecord =>
  channel !== null && channel.type === 'standard' && !channel.systemChannelType

/** Picked tags keep their identity. Resolve only the remaining plain text by name.
 * Ambiguous typed names must be picked before they can address anyone. */
export function mentionedPeople(text: string, ranges: ReturnType<typeof collectMentionRanges>, users: UserRecord[]) {
  let plain = text
  const selected = new Set<string>()
  for (const range of [...ranges].reverse()) {
    if (text.slice(range.start, range.end) !== range.text) continue
    plain = plain.slice(0, range.start) + ' ' + plain.slice(range.end)
    if (range.type === 'user') selected.add(range.id)
  }
  const byName = new Map<string, string[]>()
  for (const user of mentionableUsers(users)) {
    if (!user.displayName) continue
    const name = user.displayName.toLowerCase()
    byName.set(name, [...(byName.get(name) ?? []), user.id])
  }
  // Prefer the longest complete name ("Alex Smith" over "Alex").
  const names = [...byName.keys()].sort((a, b) => b.length - a.length)
  for (const token of plain.matchAll(/@/g)) {
    const tail = plain.slice(token.index + 1).toLowerCase()
    const match = names.find(name => tail.startsWith(name) && !/^\w/.test(tail.slice(name.length)))
    if (!match) continue
    const ids = byName.get(match)!
    if (ids.length > 1) return { ambiguous: true, ids: [] }
    selected.add(ids[0]!)
  }
  return { ambiguous: false, ids: [...selected] }
}

export type MentionDelivery = {
  channelMentionUserIds: string[]
  directUserIds?: string[]
}

/** A first message may still contain tags for someone removed from To. Their words stay in the text. */
export const openingMentions = (
  text: string,
  ranges: ReturnType<typeof collectMentionRanges>,
  agentMentions: AgentMention[],
  recipients: Recipient[],
  users: UserRecord[],
  viewer: string | undefined,
) => {
  const people = new Set(recipients.filter(item => item.kind === 'user').map(item => item.id))
  const agents = new Set(recipients.filter(item => item.kind === 'agent').map(item => item.id))
  const selected = agentMentions.filter(item => agents.has(item.agentId))
  if (!ranges.some(range => range.type !== 'channel')) {
    return { agentMentions: selected, ...(agentMentions.length ? { channelMentionUserIds: [] } : {}) }
  }
  const addressed = mentionedPeople(text, ranges, users.filter(user => people.has(user.id)))
  if (addressed.ambiguous) return null
  return {
    agentMentions: selected,
    channelMentionUserIds: addressed.ids.filter(id => id !== viewer && people.has(id)),
  }
}

export type MentionChoice = 'direct' | 'invite' | 'channel'
