/**
 * How a run's transcript names the reply thread a turn belongs to
 * (docs/standards/reply-threads.md → "Reply threads (#233)").
 *
 * A thread's token is `#` and the first six hex characters of its root
 * message's id. A top-level message is the root of its own thread, replies or
 * not, so it carries its own token; a reply carries its root's. The label is a
 * function of the message's ids alone — never of a window, a count or what
 * anyone wrote — so a turn reads the same in every run, every window, a
 * resumed checkpoint and a continuation, and a reply still names a root that
 * scrolled out of the window or was withheld from it.
 */
export const threadTokenOf = (rootOrSelfId: string): string => `#${rootOrSelfId.slice(0, 6)}`

/** `[#a3f9c1]` for a top-level message, `[in #a3f9c1]` for a reply under that root. */
export const threadLabelOf = (message: { id: string; rootMessageId?: string | null }): string =>
  message.rootMessageId
    ? `[in ${threadTokenOf(message.rootMessageId)}]`
    : `[${threadTokenOf(message.id)}]`

/** A turn's text with its label opening the first line, one space before the rest. */
export const withThreadLabel = (label: string | undefined, text: string): string => {
  if (!label) return text
  return text ? `${label} ${text}` : label
}
