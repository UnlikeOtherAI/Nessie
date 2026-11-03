import { COLLAB_PRESENCE_LIMITS, type CollabSectionAnchor } from '@nessie/schemas'

/**
 * Where in a document somebody is, decided from structure alone: the heading
 * sequence of the body and a position in it. Nothing here reads what a
 * heading says, only which one it is — `{ headingText, ordinal }` names the
 * ordinal-th heading with that text, so a document with two "Notes" sections
 * still points at one of them, and an inserted heading above costs one frame
 * of mislabel rather than a shared slug function (overview.md → Decisions).
 *
 * Pure, with the DOM read kept to `readHeadings` and `headingPrecedes` in the
 * hooks, so the walk, the ordinal and the idle clock answer in
 * `admin/test/document-anchor.test.ts` without a browser.
 */

export type HeadingInfo = {
  text: string
  level: number
  /** Offsets from the body's top edge, in CSS pixels. */
  top: number
  bottom: number
}

/** A heading's text as the anchor carries it: trimmed and bounded. */
export const headingAnchorText = (raw: string): string =>
  raw.replace(/\s+/g, ' ').trim().slice(0, COLLAB_PRESENCE_LIMITS.maxHeadingChars)

/** The anchor for the heading at `index`, with its ordinal among same-text headings. */
export const sectionAnchorAt = (
  headings: Pick<HeadingInfo, 'text'>[],
  index: number,
): CollabSectionAnchor | null => {
  const heading = headings[index]
  if (!heading || !heading.text) return null
  let ordinal = 0
  for (let at = 0; at < index; at += 1) {
    if (headings[at]?.text === heading.text) ordinal += 1
  }
  return { kind: 'section', headingText: heading.text, ordinal }
}

/** The last heading whose top is at or above `line`, or -1 before the first. */
export const headingIndexAtLine = (headings: Pick<HeadingInfo, 'top'>[], line: number): number => {
  let found = -1
  for (let at = 0; at < headings.length; at += 1) {
    if ((headings[at]?.top ?? Number.POSITIVE_INFINITY) <= line) found = at
    else break
  }
  return found
}

/** The heading an anchor names, or -1 when this copy of the body has no such heading. */
export const headingIndexFor = (
  headings: Pick<HeadingInfo, 'text'>[],
  anchor: CollabSectionAnchor,
): number => {
  let seen = 0
  for (let at = 0; at < headings.length; at += 1) {
    if (headings[at]?.text !== anchor.headingText) continue
    if (seen === anchor.ordinal) return at
    seen += 1
  }
  return -1
}

/**
 * A section runs from its heading's top to the next heading of the same or a
 * higher level, or to the end of the body.
 */
export const sectionBounds = (
  headings: Pick<HeadingInfo, 'level' | 'top'>[],
  index: number,
  bodyEnd: number,
): { top: number; bottom: number } | null => {
  const heading = headings[index]
  if (!heading) return null
  let bottom = bodyEnd
  for (let at = index + 1; at < headings.length; at += 1) {
    const next = headings[at]
    if (next && next.level <= heading.level) {
      bottom = next.top
      break
    }
  }
  return { top: heading.top, bottom: Math.max(heading.top, bottom) }
}

/**
 * The idle clock: a visible tab with no input for `idleAfterMs` is idle, and
 * any input brings it back. Nothing is scheduled here — the hook asks on its
 * own cadence — so a fake clock proves the threshold exactly.
 */
export const createIdleTracker = (options: { idleAfterMs?: number; now?: () => number } = {}) => {
  const now = options.now ?? Date.now
  const idleAfter = options.idleAfterMs ?? COLLAB_PRESENCE_LIMITS.idleAfterMs
  let lastInputAt = now()
  return {
    activity: (): void => { lastInputAt = now() },
    isIdle: (): boolean => now() - lastInputAt >= idleAfter,
    /** How long until idle from now, for a timer that wants to fire exactly then. */
    remainingMs: (): number => Math.max(0, idleAfter - (now() - lastInputAt)),
  }
}
