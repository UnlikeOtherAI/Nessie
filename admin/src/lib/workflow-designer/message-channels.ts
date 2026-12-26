import type { ChannelRecord } from '../api-client'

/**
 * The channels a Message Send step can post to when a person runs the workflow,
 * read off the facts the runner checks (`worker/src/control/workflow-message-send.ts`):
 * the person is in the room, the room takes everyone's messages and it is not a
 * system room. The list the server returns is already the selected team's live
 * channels, and the worker checks again at send time. The iPhone and Android
 * inspectors keep the same rule.
 */
export const postableMessageChannels = (channels: ChannelRecord[]): ChannelRecord[] =>
  channels.filter((channel) =>
    channel.viewerCanPost === true && !channel.adminOnlyPosting && !channel.systemChannelType)
