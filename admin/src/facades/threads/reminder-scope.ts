/**
 * Whether the active conversation surface should poll pending agent reminders.
 * Skips system channels, agent DM home screens (before a conversation thread is
 * opened), and rooms the viewer has not joined.
 */
export const shouldPollConversationReminders = (input: {
  activeChannel: { systemChannelType?: string | null; type: string; viewerIsMember?: boolean } | null | undefined
  activeThreadId: string | null | undefined
  inSessionHome?: boolean
}): boolean => Boolean(
  input.activeThreadId
  && input.activeChannel
  && !input.activeChannel.systemChannelType
  && !input.inSessionHome
  && (input.activeChannel.type === 'dm' || input.activeChannel.viewerIsMember === true),
)
