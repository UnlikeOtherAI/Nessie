import { DEFAULT_TIME_ZONE } from '@nessie/schemas'

import { messageStamp } from './run-clock.js'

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
 * The label also carries when the message itself was written, on the run's
 * clock (`messageStamp`, `run-clock.ts`), so the model can tell how long ago
 * a turn was and an old turn from another thread reads as old. It is the
 * message's own `createdAt` in the run's zone, never the clock, so it keeps
 * the turn byte-stable across runs that keep time in the same zone.
 */
export const threadTokenOf = (rootOrSelfId: string): string => `#${rootOrSelfId.slice(0, 6)}`

/**
 * `[#a3f9c1 Tue 2026-12-08 14:38 CET]` for a top-level message, `[in #a3f9c1
 * Tue 2026-12-08 14:38 CET]` for a reply under that root, in `timeZone` (UTC when no
 * zone is given). A caller with no creation date gets the undated `[#a3f9c1]`
 * / `[in #a3f9c1]` rather than an invented time.
 */
export const threadLabelOf = (message: {
  id: string; rootMessageId?: string | null; createdAt?: Date | null
}, timeZone: string = DEFAULT_TIME_ZONE): string => {
  const written = message.createdAt && !Number.isNaN(message.createdAt.getTime())
    ? ` ${messageStamp(message.createdAt, timeZone)}` : ''
  return message.rootMessageId
    ? `[in ${threadTokenOf(message.rootMessageId)}${written}]`
    : `[${threadTokenOf(message.id)}${written}]`
}

/** A turn's text with its label opening the first line, one space before the rest. */
export const withThreadLabel = (label: string | undefined, text: string): string => {
  if (!label) return text
  return text ? `${label} ${text}` : label
}
