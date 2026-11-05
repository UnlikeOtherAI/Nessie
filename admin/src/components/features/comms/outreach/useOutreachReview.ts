import { useEffect, useRef, useState } from 'react'
import type { OutreachAudience, OutreachBatchPreview } from '@nessie/schemas'

import { useReviewOutreachBatch } from '../../../../facades/comms/outreach'

/**
 * `reading` — the audience is being read; `audience` is how far, once the
 * first answer is in. `ready` — who gets it, in which language and at what
 * cost is known. `failed` — a step did not go through, and nothing may be
 * sent on a guess.
 */
export type ReviewState =
  | { audience: OutreachAudience | null; phase: 'reading' }
  | { audience: OutreachAudience; phase: 'ready'; preview: OutreachBatchPreview; revision: number }
  | { error: unknown; phase: 'failed' }

/**
 * Works out what a batch's Send would do (docs/standards/outreach.md → "The
 * audience is read as a person"). The people are read from the CRM as the
 * person reviewing, a slice a request, so this starts over once and then asks
 * again until the server has rendered and priced the batch. A null id reads
 * nothing: the dialog is closed.
 */
export const useOutreachReview = (batchId: string | null): {
  /** Send was refused because the audience moved since it was read: this read is that second one. */
  changed: boolean
  reread: () => void
  retry: () => void
  state: ReviewState
} => {
  const { mutateAsync } = useReviewOutreachBatch()
  // The mutation's functions are new on every render; the read loop must not restart with them.
  const review = useRef(mutateAsync)
  review.current = mutateAsync
  const [state, setState] = useState<ReviewState>({ audience: null, phase: 'reading' })
  const [attempt, setAttempt] = useState(0)
  const [changed, setChanged] = useState(false)

  useEffect(() => {
    if (!batchId) return undefined
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let release: (() => void) | undefined
    setState({ audience: null, phase: 'reading' })
    void (async () => {
      try {
        let step = await review.current({ id: batchId, restart: true })
        while (live && !step.preview) {
          setState({ audience: step.batch.audienceProgress, phase: 'reading' })
          await new Promise<void>((resolve) => { release = resolve; timer = setTimeout(resolve, 250) })
          if (!live) return
          step = await review.current({ id: batchId })
        }
        if (live && step.preview) {
          setState({ audience: step.batch.audienceProgress, phase: 'ready', preview: step.preview,
            revision: step.batch.revision })
        }
      } catch (error) {
        if (live) setState({ error, phase: 'failed' })
      }
    })()
    return () => { live = false; clearTimeout(timer); release?.() }
  }, [attempt, batchId])

  const retry = () => { setState({ audience: null, phase: 'reading' }); setAttempt((count) => count + 1) }
  return { changed, reread: () => { setChanged(true); retry() }, retry, state }
}
