export const countUnreadChannelMessages = (channels: readonly { unreadCount?: number }[]): number =>
  channels.reduce((total, channel) => total + (channel.unreadCount ?? 0), 0)
