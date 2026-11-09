import { useCallback, useEffect, useRef, useState } from 'react'

import { useUpdateOutboxItem } from '../../../../facades/comms/outbox'
import type { OutboxItem, OutboxMessage } from './outbox-model'

/** How long after the last keystroke an edit is saved. */
const SAVE_AFTER_MS = 700

/** One message's unsaved edit and its save chain. It exists only while there is a draft. */
type Pending = {
  /** The item as last seen, so a draft can still be saved when the page goes away. */
  item: OutboxItem
  timer?: ReturnType<typeof setTimeout>
  /** The chain saves wait on; it never rejects, so one failure cannot block the next save. */
  chain: Promise<void>
  /**
   * The revision this draft is based on. Only this hook's own saves move it:
   * a newer revision from somebody else is refused at the next save, never
   * adopted under the draft (docs/standards/clients-outbox.md → "Lifecycle").
   */
  revision: number
  /** The words the server last took, so an unchanged draft is not saved again. */
  saved?: OutboxMessage
}

/**
 * A reviewer's edits to the messages they read: shown at once, saved a moment
 * after they stop typing, saved again before any answer leaves and when the
 * page goes away. An answer waits for its save and stops if the save fails,
 * keeping the draft to try again. A message somebody else changed meanwhile
 * is refused, not merged; the page lets the draft go (`forget`) so the
 * reviewer reads their version. A save made while typing that is refused is
 * told to `onRefused` at once, so nobody types on over words that cannot land.
 */
export const useOutboxDrafts = (onRefused: (id: string, error: unknown) => void) => {
  const refused = useRef(onRefused)
  useEffect(() => { refused.current = onRefused }, [onRefused])
  const update = useUpdateOutboxItem()
  const save = update.mutateAsync
  const [drafts, setDrafts] = useState<ReadonlyMap<string, OutboxMessage>>(() => new Map())
  const latest = useRef(drafts)
  const pending = useRef(new Map<string, Pending>())
  useEffect(() => { latest.current = drafts }, [drafts])

  /** Saves the draft as it stands now, after any save already under way; rejects when the save fails. */
  const saveNow = useCallback((id: string): Promise<void> => {
    const entry = pending.current.get(id)
    if (!entry) return Promise.resolve()
    if (entry.timer) clearTimeout(entry.timer)
    entry.timer = undefined
    const run = entry.chain.then(async () => {
      const message = latest.current.get(id)
      if (!message || message === entry.saved) return
      const saved = await save({ expectedRevision: entry.revision, id, message })
      entry.revision = saved.revision
      entry.saved = message
    })
    entry.chain = run.catch(() => undefined)
    return run
  }, [save])
  const saveNowRef = useRef(saveNow)
  useEffect(() => { saveNowRef.current = saveNow }, [saveNow])

  // Leaving the Outbox inside the pause after typing still saves what was typed; nobody is left to tell of a refusal.
  useEffect(() => () => {
    for (const [id, entry] of pending.current) {
      if (entry.timer) void saveNowRef.current(id).catch(() => undefined)
    }
  }, [])

  const change = useCallback((item: OutboxItem, message: OutboxMessage) => {
    setDrafts((current) => new Map(current).set(item.id, message))
    latest.current = new Map(latest.current).set(item.id, message)
    const existing = pending.current.get(item.id)
    const entry = existing ?? { chain: Promise.resolve(), item, revision: item.revision }
    entry.item = item
    pending.current.set(item.id, entry)
    if (entry.timer) clearTimeout(entry.timer)
    entry.timer = setTimeout(() => {
      void saveNow(item.id).catch((error: unknown) => { refused.current(item.id, error) })
    }, SAVE_AFTER_MS)
  }, [saveNow])

  /** The item as the reviewer sees it: their words over the server's. */
  const withDraft = useCallback((item: OutboxItem): OutboxItem => {
    const message = drafts.get(item.id)
    return message && item.status === 'to_review' ? { ...item, message } : item
  }, [drafts])

  /** An answered or refused item's draft is spent. */
  const forget = useCallback((id: string) => {
    const entry = pending.current.get(id)
    if (entry?.timer) clearTimeout(entry.timer)
    pending.current.delete(id)
    const kept = new Map(latest.current)
    kept.delete(id)
    latest.current = kept
    setDrafts((current) => {
      if (!current.has(id)) return current
      const next = new Map(current)
      next.delete(id)
      return next
    })
  }, [])

  /**
   * Saves what is waiting and answers with the words and revision an answer
   * must name. A failed save rejects, so the answer never leaves with words
   * the server did not take.
   */
  const flush = useCallback(async (item: OutboxItem): Promise<{ message: OutboxMessage; revision: number }> => {
    const entry = pending.current.get(item.id)
    if (!entry) return { message: item.message, revision: item.revision }
    await saveNow(item.id)
    return { message: latest.current.get(item.id) ?? item.message, revision: entry.revision }
  }, [saveNow])

  return { change, flush, forget, withDraft }
}
