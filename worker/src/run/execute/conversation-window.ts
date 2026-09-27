/**
 * How much of a conversation a run opens with.
 *
 * The window used to be the newest 20 messages, so it slid by one with every
 * message and no two runs began with the same bytes: a provider's prompt cache
 * never matched past the system prompt. It now advances in steps. Between
 * advances a run's conversation is the previous run's plus what was said
 * since, which is a prefix a provider can read back from its cache; an advance
 * drops the oldest step at once and the prefix starts growing again.
 *
 * The size is a function of how many messages the conversation holds, and
 * nothing else. Two runs over the same conversation agree on it without
 * either having stored anything.
 *
 * Spec: docs/plans/2026-09-27-history-lookup-and-cache-stable-context.md.
 */
export const CONVERSATION_WINDOW_MIN = 20
export const CONVERSATION_WINDOW_STEP = 20

/** The number of newest messages shown from a conversation of `total`. */
export const conversationWindowSize = (total: number): number => {
  if (!Number.isFinite(total) || total <= 0) return 0
  const count = Math.trunc(total)
  if (count <= CONVERSATION_WINDOW_MIN) return count
  return CONVERSATION_WINDOW_MIN + ((count - CONVERSATION_WINDOW_MIN) % CONVERSATION_WINDOW_STEP)
}
