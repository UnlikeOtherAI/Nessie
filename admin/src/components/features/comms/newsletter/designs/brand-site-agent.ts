import {
  NEWSLETTER_EMAIL_LIMITS,
  NEWSLETTER_SOCIAL_NETWORKS,
  NEWSLETTER_STOCK_INDUSTRIES,
  NEWSLETTER_STOCK_SLOT_IDS,
  type NewsletterBrand,
  type NewsletterSocialLink,
  type NewsletterStockIndustry,
  type NewsletterStockSlot,
} from '@nessie/schemas'
import type { SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'

import { objectSchema, observationLease, pageTool, refSchema, refuse } from './page-tool-kit'

/** An address the pages row keeps: the same test the row applies before it saves. */
export const isPageAddress = (url: string): boolean =>
  url.trim().length <= NEWSLETTER_EMAIL_LIMITS.urlCharacters && /^(https?:\/\/|mailto:)\S+$/i.test(url.trim())

/** What the brand panel shows now, read from the same state its controls set. */
export type BrandAgentView = {
  brand: NewsletterBrand
  /** Text is being typed into one of the panel's fields. */
  editing: boolean
  /** The pages rows on screen, a row still being typed included. */
  pages: readonly NewsletterSocialLink[]
  /** The place the picture picker is open for. */
  picking: NewsletterStockSlot | null
  /** Own pictures need the team's pictures folder; without one the panel offers none. */
  picturesFolder: boolean
}

export type BrandAgentOwner = {
  available: () => boolean
  view: () => BrandAgentView
  /** Each write resolves true once saved, false when refused; the panel says why as it does after a click. */
  trade: (industry: NewsletterStockIndustry | null) => Promise<boolean>
  pages: (links: NewsletterSocialLink[]) => Promise<boolean>
  clear: (place: NewsletterStockSlot) => Promise<boolean>
  pick: (place: NewsletterStockSlot) => void | Promise<void>
}

const place = { enum: [...NEWSLETTER_STOCK_SLOT_IDS] }
const schemas = {
  inspect: objectSchema({}),
  trade: objectSchema({ observation: refSchema, trade: { enum: [...NEWSLETTER_STOCK_INDUSTRIES, null] } },
    ['observation', 'trade']),
  pages: objectSchema({ observation: refSchema, pages: { type: 'array', maxItems: NEWSLETTER_EMAIL_LIMITS.socialLinks,
    items: objectSchema({ network: { enum: [...NEWSLETTER_SOCIAL_NETWORKS] },
      url: { type: 'string', minLength: 1, maxLength: NEWSLETTER_EMAIL_LIMITS.urlCharacters } }, ['network', 'url']) } },
  ['observation', 'pages']),
  clear_picture: objectSchema({ observation: refSchema, place }, ['observation', 'place']),
  open_picker: objectSchema({ observation: refSchema, place }, ['observation', 'place']),
}

/**
 * Newsletter › Settings › the brand panel's page tools (docs/standards/newsletter.md
 * → "Designs"), through the same settings write its trade select, pages rows
 * and Clear buttons make. Choosing a picture stays with the picture picker's
 * own controls: these tools only open it for a place.
 */
export const createBrandSiteAgentCapabilities = (owner: BrandAgentOwner): SiteAgentCapabilityDefinition[] => {
  const version = () => {
    const view = owner.view()
    return JSON.stringify([view.brand, view.pages, view.picking, view.picturesFolder])
  }
  const lease = observationLease<null>('newsletter_brand', version)
  const ready = () => {
    if (!owner.available()) refuse('newsletter_brand_unavailable')
    if (owner.view().editing) refuse('newsletter_brand_edit_in_progress')
  }
  /** While the picker is open the panel behind it waits, for a click as for a tool. */
  const behindPicker = () => {
    const view = owner.view()
    if (view.picking) refuse('newsletter_brand_picker_open')
    return view
  }
  const saved = async (write: () => Promise<boolean>) => {
    behindPicker()
    lease.clear()
    return await write() ? { status: 'saved' } : refuse('newsletter_brand_not_saved')
  }
  const pictures = () => {
    const view = behindPicker()
    if (!view.picturesFolder) refuse('newsletter_brand_no_pictures_folder')
    return view
  }
  const tool = (name: keyof typeof schemas, description: string, write: boolean,
    execute: (input: Record<string, unknown>) => unknown) => pageTool({
    description, execute, inspect: name === 'inspect', lease, name, prefix: 'newsletter_brand',
    ready, schema: schemas[name], write,
  })
  return [
    tool('inspect', 'Inspect the newsletter brand panel: the team\'s trade, its pages elsewhere, and which picture '
      + 'places have the team\'s own picture. References expire when the panel changes.', false, () => {
      const view = owner.view()
      return { observation: lease.issue(null), trade: view.brand.industry, trades: NEWSLETTER_STOCK_INDUSTRIES,
        pages: view.pages.map((link) => ({ network: link.network, url: link.url.slice(0, 300),
          finished: isPageAddress(link.url) })),
        networks: NEWSLETTER_SOCIAL_NETWORKS, maxPages: NEWSLETTER_EMAIL_LIMITS.socialLinks,
        picturesAvailable: view.picturesFolder, pickerOpenFor: view.picking,
        places: NEWSLETTER_STOCK_SLOT_IDS.map((slot) => ({ place: slot, own: !!view.brand.ownPictures[slot] })) }
    }),
    tool('trade', 'Set the team\'s trade (null for none), whose stock pictures the designs are shown with.', true,
      (input) => saved(() => owner.trade(input.trade as NewsletterStockIndustry | null))),
    tool('pages', 'Replace the team\'s pages elsewhere with this list, in order. Each address starts with https://, '
      + 'http:// or mailto:.', true, (input) => {
      const links = (input.pages as NewsletterSocialLink[])
        .map((link) => ({ network: link.network, url: link.url.trim() }))
      if (links.some((link) => !isPageAddress(link.url))) refuse('newsletter_brand_invalid_address')
      return saved(() => owner.pages(links))
    }),
    tool('clear_picture', 'Clear the team\'s own picture from one place; the trade\'s stock picture shows there '
      + 'again.', true, (input) => {
      const view = pictures()
      if (!view.brand.ownPictures[input.place as NewsletterStockSlot]) refuse('newsletter_brand_place_has_no_picture')
      return saved(() => owner.clear(input.place as NewsletterStockSlot))
    }),
    tool('open_picker', 'Open the picture picker for one place. Choosing or uploading a picture stays with the '
      + 'picker\'s own controls and the person using them.', false, async (input) => {
      pictures()
      lease.clear()
      await owner.pick(input.place as NewsletterStockSlot)
      return { status: 'picker_open' }
    }),
  ]
}
