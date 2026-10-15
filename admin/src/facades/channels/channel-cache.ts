import type { ChannelRecord } from '../../lib/api-client'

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

  return current.map((entry) => entry.id !== channel.id ? entry : {
    ...channel,
    // A generic mutation ACK is not a new canonical people read.
    ...(channel.directMessageParticipants === undefined && entry.directMessageParticipants !== undefined ? {
      label: entry.label, directMessageParticipants: entry.directMessageParticipants,
    } : {}),
    ...(channel.personalAssistantPresences === undefined && entry.personalAssistantPresences !== undefined ? {
      personalAssistantPresences: entry.personalAssistantPresences,
    } : {}),
  })
}
