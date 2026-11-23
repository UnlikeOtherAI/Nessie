import type { NewsletterDesign } from '@nessie/schemas'

import { newsletterDesignListing, type NewsletterDesignListing } from './listing.js'
import { NEWSLETTER_DESIGN_LOADERS } from './loaders.js'

export type NewsletterDesignId = keyof typeof NEWSLETTER_DESIGN_LOADERS

/** The designs a person meets first, in this order; the rest follow by their id. */
const FIRST: readonly string[] = [
  'full-edition', 'founder-letter', 'new-arrivals', 'event-invite', 'welcome-aboard', 'travel-dispatch',
]

const order = (id: string): number => {
  const at = FIRST.indexOf(id)
  return at < 0 ? FIRST.length : at
}

/** Every design's id, in the order the store shows them. */
export const NEWSLETTER_DESIGN_IDS: readonly NewsletterDesignId[] =
  (Object.keys(NEWSLETTER_DESIGN_LOADERS) as NewsletterDesignId[])
  .sort((one, other) => order(one) - order(other) || one.localeCompare(other))

/**
 * A design module's design. Each is typed by its own words, which a function
 * taking any design's words cannot be assigned to, so it is read as the
 * contract's general design here, once; `validateNewsletterDesign` and the
 * catalogue's tests are what hold each file to the contract.
 */
const designOf = (module: { default: object }): NewsletterDesign => module.default as NewsletterDesign

export const isNewsletterDesignId = (id: string): id is NewsletterDesignId =>
  Object.hasOwn(NEWSLETTER_DESIGN_LOADERS, id)

/** One design, or null for an id that is none. */
export const loadNewsletterDesign = async (id: string): Promise<NewsletterDesign | null> =>
  isNewsletterDesignId(id) ? designOf(await NEWSLETTER_DESIGN_LOADERS[id]()) : null

let loading: Promise<NewsletterDesign[]> | null = null

/** Every design, in the store's order. A failed load is tried again when somebody asks again, not remembered. */
export const loadNewsletterDesigns = (): Promise<NewsletterDesign[]> => {
  loading ??= Promise.all(NEWSLETTER_DESIGN_IDS.map((id) => NEWSLETTER_DESIGN_LOADERS[id]()))
    .then((modules) => modules.map(designOf))
    .catch((error: unknown) => {
      loading = null
      throw error
    })
  return loading
}

let listing: Promise<NewsletterDesignListing[]> | null = null

/** Every design as a list shows it, in the store's order. */
export const loadNewsletterDesignListings = (): Promise<NewsletterDesignListing[]> => {
  listing ??= loadNewsletterDesigns().then((designs) => designs.map(newsletterDesignListing))
    .catch((error: unknown) => {
      listing = null
      throw error
    })
  return listing
}
