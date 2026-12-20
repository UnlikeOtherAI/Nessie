import type { ChannelRecord, UserRecord } from '../../lib/api-client'

export const upsertChannel = (
  current: ChannelRecord[] | undefined,
  channel: ChannelRecord,
): ChannelRecord[] => {
  if (!current) {
    return [channel]
  }

  const existingIndex = current.findIndex((entry) => entry.id === channel.id)
  if (existingIndex === -1) {
    return [channel, ...current]
  }

  return current.map((entry) => (entry.id === channel.id ? channel : entry))
}

export const addUserChannelMembership = (
  current: UserRecord[] | undefined,
  userId: string | undefined,
  channelId: ChannelRecord['id'],
): UserRecord[] | undefined => {
  if (!current || !userId) {
    return current
  }

  return current.map((user) => (
    user.id === userId && !user.channelIds.includes(channelId)
      ? { ...user, channelIds: [...user.channelIds, channelId] }
      : user
  ))
}
