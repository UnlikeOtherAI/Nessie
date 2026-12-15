import type { ChannelRecord, UserRecord } from '../../../lib/api-client'
import type { collectMentionRanges } from '../../../lib/markdown-editor'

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

export type MentionChoice = 'direct' | 'invite' | 'channel'
