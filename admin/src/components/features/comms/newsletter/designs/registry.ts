import { useCallback, useEffect, useState } from 'react'
import type { NewsletterDesign } from '@nessie/schemas'

/**
 * Nessie's designs (docs/standards/newsletter.md → "Designs"). Each is a
 * module of its own under `catalogue/`, found here by its file and loaded when
 * the design store opens: fifty emails in seven languages are no part of the
 * admin a person opens. Adding a design is adding its file.
 */
const MODULES = import.meta.glob<{ default: NewsletterDesign }>('./catalogue/*.ts')

/** The designs a person meets first, in this order; the rest follow by their id. */
const FIRST = ['full-edition', 'founder-letter', 'new-arrivals', 'event-invite', 'welcome-aboard', 'travel-dispatch']

const order = (design: NewsletterDesign): number => {
  const at = FIRST.indexOf(design.id)
  return at < 0 ? FIRST.length : at
}

let loading: Promise<NewsletterDesign[]> | null = null

export const loadNewsletterDesigns = (): Promise<NewsletterDesign[]> => {
  loading ??= Promise.all(Object.values(MODULES).map((load) => load()))
    .then((modules) => modules.map((module) => module.default)
      .sort((one, other) => order(one) - order(other) || one.id.localeCompare(other.id)))
    .catch((error: unknown) => {
      // A failed load is tried again when somebody asks again, not remembered.
      loading = null
      throw error
    })
  return loading
}

export const NEWSLETTER_DESIGN_COUNT = Object.keys(MODULES).length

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
