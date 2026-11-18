/**
 * The Chat section's addresses (docs/plans/2026-11-17-family-teams/as-built.md
 * → "Starting set and Chat"): the list, and one chat. Plain functions, so the
 * navigation gate and every section that opens a chat build the same address.
 */
export const FAMILY_CHAT_ROOT = '/family/chat'

/** One chat, in the Chat section: `/family/chat/:channelId`. */
export const familyConversationPath = (channelId: string): string =>
  `${FAMILY_CHAT_ROOT}/${encodeURIComponent(channelId)}`
