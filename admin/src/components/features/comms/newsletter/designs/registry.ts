import { useCallback, useEffect, useState } from 'react'
import type { NewsletterDesign } from '@nessie/schemas'
import { NEWSLETTER_DESIGN_IDS, loadNewsletterDesigns } from '@nessie/newsletter-designs'

/**
 * Nessie's designs (docs/standards/newsletter.md → "Designs") live in
 * `@nessie/newsletter-designs`, one lazily loaded module a design, so fifty
 * emails in seven languages are no part of the admin a person opens. They
 * load when the design store opens.
 */
export const NEWSLETTER_DESIGN_COUNT = NEWSLETTER_DESIGN_IDS.length

/** The designs, once they are loaded; `failed` with a way to try again when they could not be. */
export const useNewsletterDesigns = (enabled = true): {
  designs: readonly NewsletterDesign[] | null
  failed: boolean
  retry: () => void
} => {
  const [designs, setDesigns] = useState<readonly NewsletterDesign[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!enabled) return undefined
    let current = true
    setFailed(false)
    loadNewsletterDesigns()
      .then((loaded) => { if (current) setDesigns(loaded) })
      .catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [attempt, enabled])
  const retry = useCallback(() => setAttempt((count) => count + 1), [])
  return { designs, failed, retry }
}
