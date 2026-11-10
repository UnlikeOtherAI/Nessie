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
 *
 * The label also carries the UTC day the message itself was written, so an old
 * turn from another thread reads as old. The day is the message's own
 * `createdAt`, never the clock, so it keeps the turn byte-stable across runs.
 */
export const threadTokenOf = (rootOrSelfId: string): string => `#${rootOrSelfId.slice(0, 6)}`

/**
 * `[#a3f9c1 2026-10-25]` for a top-level message, `[in #a3f9c1 2026-10-25]` for
 * a reply under that root. A caller with no creation date gets the undated
 * `[#a3f9c1]` / `[in #a3f9c1]` rather than an invented day.
 */
export const threadLabelOf = (message: {
  id: string; rootMessageId?: string | null; createdAt?: Date | null
}): string => {
  const written = message.createdAt && !Number.isNaN(message.createdAt.getTime())
    ? ` ${message.createdAt.toISOString().slice(0, 10)}` : ''
  return message.rootMessageId
    ? `[in ${threadTokenOf(message.rootMessageId)}${written}]`
    : `[${threadTokenOf(message.id)}${written}]`
}

/** A turn's text with its label opening the first line, one space before the rest. */
export const withThreadLabel = (label: string | undefined, text: string): string => {
  if (!label) return text
  return text ? `${label} ${text}` : label
}
