/**
 * The family sections' deeper addresses, beside the section roots in
 * `family-sections.ts`: one chat in Chat, and a child's page, chat and
 * memories in Parents (fixed by the family build contract). Plain functions
 * in the navigation layer, so the sections and the gate's address mapping
 * (`family-addresses.ts`) build the same address. A child's chat and what
 * helpers remembered are addresses of their own, so a phone pushes them over
 * the child's page and Back returns to it.
 */
export const FAMILY_CHAT_ROOT = '/family/chat'

/** One chat, in the Chat section: `/family/chat/:channelId`. */
export const familyConversationPath = (channelId: string): string =>
  `${FAMILY_CHAT_ROOT}/${encodeURIComponent(channelId)}`

export const FAMILY_PARENTS_ROOT = '/family/parents'
export const FAMILY_PARENTS_PEOPLE = `${FAMILY_PARENTS_ROOT}/people`
export const FAMILY_PARENTS_PLAN = `${FAMILY_PARENTS_ROOT}/plan`

export const familyChildPath = (userId: string): string =>
  `${FAMILY_PARENTS_ROOT}/children/${encodeURIComponent(userId)}`

/** One chat of a child's with a helper, as its parents read it. */
export const familyChildChatPath = (userId: string, threadId: string): string =>
  `${familyChildPath(userId)}/chats/${encodeURIComponent(threadId)}`

export const familyChildMemoriesPath = (userId: string): string => `${familyChildPath(userId)}/memories`
