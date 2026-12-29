import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import type { NewsletterEmailDocument } from '@nessie/schemas'

import { useWriteNewsletterContent } from '../../../../../facades/comms-newsletter/hooks'

/** How long the email rests after a change before it is written: long enough to type a sentence through. */
const REST_MS = 1_200

/**
 * `saved` — what is on the canvas is stored. `pending` — a change is waiting
 * or on its way. `conflict` — somebody else wrote the email since it was
 * opened here, and writing over them would lose their work. `failed` — the
 * write did not go through and is tried again on the next change, or by hand.
 */
export type BuilderSaveState = 'conflict' | 'failed' | 'pending' | 'saved'

/**
 * The builder saves by itself. Every change waits a moment and is then
 * written over the revision this screen last read, one write at a time; a
 * change made while a write is out goes in the next one. The server refuses a
 * write over a revision that has moved, and the builder then stops writing
 * rather than overwrite (docs/standards/newsletter.md → "The email").
 */
export const useBuilderSave = (campaignId: string, openedAtRevision: number) => {
  const { mutateAsync } = useWriteNewsletterContent()
  const [state, setState] = useState<BuilderSaveState>('saved')
  const revision = useRef(openedAtRevision)
  const waiting = useRef<NewsletterEmailDocument | null>(null)
  const timer = useRef<number | null>(null)
  const writing = useRef<Promise<void> | null>(null)
  const stopped = useRef(false)
  // The mutation's function is new on every render. Everything below reads it through this, so
  // the timer, the flush and the leaving-write keep one identity for the builder's whole life —
  // an effect that re-ran with it would write on every keystroke.
  const send = useRef(mutateAsync)
  useEffect(() => { send.current = mutateAsync })

  const write = useCallback(async (): Promise<void> => {
    // One write at a time: the next one must carry the revision this one answers with.
    while (waiting.current && !stopped.current) {
      const content = waiting.current
      waiting.current = null
      setState('pending')
      try {
        const result = await send.current({ baseRevision: revision.current, content, id: campaignId })
        revision.current = result.contentRevision
      } catch (error) {
        if (error instanceof ApiClientError && error.code === 'NEWSLETTER_CONTENT_CONFLICT') {
          stopped.current = true
          setState('conflict')
          return
        }
        // Kept for the retry, unless a newer change has already replaced it.
        waiting.current ??= content
        setState('failed')
        return
      }
    }
    if (!stopped.current) setState('saved')
  }, [campaignId])

  /** Joining a write is only successful when it saved every change and saw no conflict. */
  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    // A change made while a write is out is taken by that write's own loop.
    writing.current ??= write().finally(() => { writing.current = null })
    await writing.current
    return !stopped.current && waiting.current === null
  }, [write])

  const change = useCallback((content: NewsletterEmailDocument) => {
    if (stopped.current) return
    waiting.current = content
    setState('pending')
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => { void flush() }, REST_MS)
  }, [flush])

  // Leaving the builder writes what is waiting rather than dropping it.
  useEffect(() => () => { void flush() }, [flush])

  return { change, flush, state }
}
