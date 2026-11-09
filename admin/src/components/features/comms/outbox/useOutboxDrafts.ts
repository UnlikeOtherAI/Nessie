import { useCallback, useEffect, useRef, useState } from 'react'

import { useUpdateOutboxItem } from '../../../../facades/comms/outbox'
import type { OutboxItem, OutboxMessage } from './outbox-model'

/** How long after the last keystroke an edit is saved. */
const SAVE_AFTER_MS = 700

type Pending = {
  timer?: ReturnType<typeof setTimeout>
  saving: Promise<void>
  revision: number
  /** The words the server last took, so an unchanged draft is not saved again. */
  saved?: OutboxMessage
}

/** The item's save chain, at the newest revision either side knows of. */
const entryFor = (pending: Map<string, Pending>, item: OutboxItem): Pending => {
  const existing = pending.get(item.id)
  if (existing && existing.revision >= item.revision) return existing
  const fresh: Pending = { revision: item.revision, saving: existing?.saving ?? Promise.resolve() }
  pending.set(item.id, fresh)
  return fresh
}

/**
 * A reviewer's edits to the messages they read: shown at once, saved a moment
 * after they stop typing, and saved before any answer leaves — so the words
 * an answer carries are the words on screen, the agent reads them when a
 * message is sent back, and the revision an answer names is the newest.
 */
export const useOutboxDrafts = () => {
  const update = useUpdateOutboxItem()
  const save = update.mutateAsync
  const [drafts, setDrafts] = useState<ReadonlyMap<string, OutboxMessage>>(() => new Map())
  const latest = useRef(drafts)
  const pending = useRef(new Map<string, Pending>())
  useEffect(() => { latest.current = drafts }, [drafts])
  useEffect(() => () => {
    for (const entry of pending.current.values()) if (entry.timer) clearTimeout(entry.timer)
  }, [])

  /** Saves the draft as it stands now, after any save already under way. */
  const saveNow = useCallback((item: OutboxItem): Promise<void> => {
    const entry = entryFor(pending.current, item)
    if (entry.timer) clearTimeout(entry.timer)
    entry.timer = undefined
    entry.saving = entry.saving.then(async () => {
      const message = latest.current.get(item.id)
      if (!message || message === entry.saved) return
      const saved = await save({ expectedRevision: entry.revision, id: item.id, message })
      entry.revision = saved.revision
      entry.saved = message
    }).catch(() => undefined)
    return entry.saving
  }, [save])

  const change = useCallback((item: OutboxItem, message: OutboxMessage) => {
    setDrafts((current) => new Map(current).set(item.id, message))
    latest.current = new Map(latest.current).set(item.id, message)
    const entry = entryFor(pending.current, item)
    if (entry.timer) clearTimeout(entry.timer)
    entry.timer = setTimeout(() => { void saveNow(item) }, SAVE_AFTER_MS)
  }, [saveNow])

  /** The item as the reviewer sees it: their words over the server's. */
  const withDraft = useCallback((item: OutboxItem): OutboxItem => {
    const message = drafts.get(item.id)
    return message && item.status === 'to_review' ? { ...item, message } : item
  }, [drafts])

  /** Saves what is waiting and answers with the words and revision an answer must name. */
  const flush = useCallback(async (item: OutboxItem): Promise<{ message: OutboxMessage; revision: number }> => {
    await saveNow(item)
    return { message: latest.current.get(item.id) ?? item.message, revision: entryFor(pending.current, item).revision }
  }, [saveNow])

  /** An answered item's draft is spent. */
  const forget = useCallback((id: string) => {
    setDrafts((current) => {
      if (!current.has(id)) return current
      const next = new Map(current)
      next.delete(id)
      return next
    })
    pending.current.delete(id)
  }, [])

  return { change, flush, forget, withDraft }
}
