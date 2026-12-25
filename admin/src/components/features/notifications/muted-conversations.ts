import type { ChannelRecord } from '@nessie/schemas'

export type MutedConversation = Pick<ChannelRecord, 'id' | 'label' | 'muted' | 'type'>

/**
 * The conversations the viewer has muted, by name. A change still saving is
 * read from `overrides`, so an Unmute leaves the list at once and comes back
 * if the save fails.
 */
export const mutedConversations = <T extends MutedConversation>(
  channels: readonly T[],
  overrides: Readonly<Record<string, boolean>>,
): T[] =>
  channels
    .filter((channel) => overrides[channel.id] ?? channel.muted ?? false)
    .sort((left, right) => left.label.localeCompare(right.label))

/** A conversation as its own list names it: a channel with `#`, a direct message by its name. */
export const conversationName = (channel: Pick<ChannelRecord, 'label' | 'type'>): string =>
  channel.type === 'dm' ? channel.label : `#${channel.label}`
