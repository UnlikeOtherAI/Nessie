import { useState } from 'react'

import { getStoredJson, setStoredJson } from '../../../../lib/storage'

/** The agent's reasoning under a prepared message, each part folding on its own. */
export const OUTBOX_FOLDS = ['reason', 'findings', 'evidence'] as const
export type OutboxFold = (typeof OUTBOX_FOLDS)[number]

/**
 * Which parts this device keeps folded, as a list of their names. It is a
 * device's reading habit, not the person's account: another browser starts
 * with every part open.
 */
export const OUTBOX_FOLDS_KEY = 'nessie.comms.outboxFoldsClosed'

/** Anything but a list of known parts reads as "all open", so a damaged value never hides reasoning. */
export const closedOutboxFolds = (stored: unknown): ReadonlySet<OutboxFold> =>
  new Set(Array.isArray(stored)
    ? OUTBOX_FOLDS.filter((fold) => stored.includes(fold))
    : [])

/**
 * The folds of the open message's reasoning, read once when it opens and
 * written on every press, so folding "What it found" on one message keeps it
 * folded on the next one and after a reload. Storage that refuses the write
 * keeps the fold for this message only (`setStoredJson` never throws).
 */
export const useOutboxFolds = () => {
  const [closed, setClosed] = useState(() => closedOutboxFolds(getStoredJson(OUTBOX_FOLDS_KEY)))
  const setOpen = (fold: OutboxFold, open: boolean) => {
    if (open !== closed.has(fold)) return
    const next = new Set(closed)
    if (open) next.delete(fold)
    else next.add(fold)
    setClosed(next)
    setStoredJson(OUTBOX_FOLDS_KEY, OUTBOX_FOLDS.filter((entry) => next.has(entry)))
  }
  return { isOpen: (fold: OutboxFold) => !closed.has(fold), setOpen }
}
