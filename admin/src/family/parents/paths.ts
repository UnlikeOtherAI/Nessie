/**
 * The Parents section's addresses (fixed by the family build contract).
 * A child's chat and what helpers remembered are addresses of their own, so a
 * phone pushes them over the child's page and Back returns to it.
 */
export const FAMILY_PARENTS_ROOT = '/family/parents'
export const FAMILY_PARENTS_PEOPLE = `${FAMILY_PARENTS_ROOT}/people`
export const FAMILY_PARENTS_PLAN = `${FAMILY_PARENTS_ROOT}/plan`

export const familyChildPath = (userId: string): string =>
  `${FAMILY_PARENTS_ROOT}/children/${encodeURIComponent(userId)}`

/** One chat of a child's with a helper, as its parents read it. */
export const familyChildChatPath = (userId: string, threadId: string): string =>
  `${familyChildPath(userId)}/chats/${encodeURIComponent(threadId)}`

export const familyChildMemoriesPath = (userId: string): string => `${familyChildPath(userId)}/memories`
