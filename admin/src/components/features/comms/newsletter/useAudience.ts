import { useEffect, useRef, useState } from 'react'
import type { NewsletterAudience } from '@nessie/schemas'

import { useResolveNewsletterAudience } from '../../../../facades/comms-newsletter/hooks'

/**
 * `resolving` — the list is being read; `audience` is how far, once the first
 * answer is in. `ready` — who gets the email is known. `failed` — a read did
 * not go through, and nothing may be sent on a guess.
 */
export type AudienceState =
  | { audience: NewsletterAudience | null; phase: 'resolving' }
  | { audience: NewsletterAudience; phase: 'ready' }
  | { error: unknown; phase: 'failed' }

/**
 * Works out who a campaign goes to (docs/standards/newsletter.md → "The
 * people are the CRM's"). The people are read from the CRM as the person
 * asking, a slice a request, so this starts over once and then asks again
 * until the answer is `ready`. A null id reads nothing: the dialog is closed.
 */
export const useAudience = (campaignId: string | null): {
  /** The send was refused because the list moved since it was read: this read is that second one. */
  changed: boolean
  /** Reads again after the list moved under the dialog (`NEWSLETTER_AUDIENCE_NOT_READY`). */
  reread: () => void
  retry: () => void
  state: AudienceState
} => {
  const { mutateAsync } = useResolveNewsletterAudience()
  // The mutation's functions are new on every render; the read loop must not restart with them.
  const resolve = useRef(mutateAsync)
  resolve.current = mutateAsync
  const [state, setState] = useState<AudienceState>({ audience: null, phase: 'resolving' })
  const [attempt, setAttempt] = useState(0)
  const [changed, setChanged] = useState(false)

  useEffect(() => {
    if (!campaignId) return undefined
    let live = true
    setState({ audience: null, phase: 'resolving' })
    void (async () => {
      try {
        let audience = await resolve.current({ id: campaignId, restart: true })
        while (live && audience.state !== 'ready') {
          setState({ audience, phase: 'resolving' })
          audience = await resolve.current({ id: campaignId })
        }
        if (live) setState({ audience, phase: 'ready' })
      } catch (error) {
        if (live) setState({ error, phase: 'failed' })
      }
    })()
    return () => { live = false }
  }, [attempt, campaignId])

  const retry = () => setAttempt((count) => count + 1)
  return { changed, reread: () => { setChanged(true); retry() }, retry, state }
}
