import type { NewsletterSocialNetwork, NewsletterSocialShape } from './newsletter-email-vocabulary.js'

/**
 * The pictures Nessie ships for a newsletter (docs/standards/newsletter.md →
 * "Stock pictures"): one set an industry, the same sixteen places in each, so
 * a template drawn with a travel company's pictures can be shown with a
 * builder's instead. They are files of the admin's own public folder, named
 * by industry and place, and a Picture block holds one by that name.
 */

export const NEWSLETTER_STOCK_INDUSTRIES = [
  'travel', 'food', 'fashion', 'beauty', 'fitness', 'technology', 'construction', 'property', 'health', 'education',
  'business', 'events',
] as const
export type NewsletterStockIndustry = (typeof NEWSLETTER_STOCK_INDUSTRIES)[number]

/** A place a set fills, and the size its picture is: a template lays out for the shape, whatever the industry. */
export const NEWSLETTER_STOCK_SLOTS = {
  /** The scene: the place, the room, the work. */
  'hero-1': { height: 800, width: 1200 },
  'hero-2': { height: 800, width: 1200 },
  /** A banner across the email. */
  'wide-1': { height: 600, width: 1200 },
  /** A story or a feature's own picture. */
  'story-1': { height: 600, width: 800 },
  'story-2': { height: 600, width: 800 },
  'story-3': { height: 600, width: 800 },
  /** One thing, close up: a product, a dish, a detail. */
  'item-1': { height: 800, width: 800 },
  'item-2': { height: 800, width: 800 },
  'item-3': { height: 800, width: 800 },
  'item-4': { height: 800, width: 800 },
  'item-5': { height: 800, width: 800 },
  'item-6': { height: 800, width: 800 },
  /** An upright picture beside text. */
  'tall-1': { height: 1000, width: 800 },
  /** A person: who writes, who was helped, who speaks. Three, so a row of people is three people. */
  'person-1': { height: 600, width: 600 },
  'person-2': { height: 600, width: 600 },
  'person-3': { height: 600, width: 600 },
} as const
export type NewsletterStockSlot = keyof typeof NEWSLETTER_STOCK_SLOTS

export const NEWSLETTER_STOCK_SLOT_IDS = Object.keys(NEWSLETTER_STOCK_SLOTS) as NewsletterStockSlot[]

export type NewsletterStockId = `${NewsletterStockIndustry}/${NewsletterStockSlot}`

export const newsletterStockId = (industry: NewsletterStockIndustry, slot: NewsletterStockSlot): NewsletterStockId =>
  `${industry}/${slot}`

export const parseNewsletterStockId = (
  value: string,
): { industry: NewsletterStockIndustry; slot: NewsletterStockSlot } | null => {
  const [industry, slot, ...rest] = value.split('/')
  if (rest.length > 0 || !industry || !slot) return null
  const known = (NEWSLETTER_STOCK_INDUSTRIES as readonly string[]).includes(industry)
  if (!known || !Object.hasOwn(NEWSLETTER_STOCK_SLOTS, slot)) {
    return null
  }
  return { industry: industry as NewsletterStockIndustry, slot: slot as NewsletterStockSlot }
}

export const isNewsletterStockId = (value: string): value is NewsletterStockId => parseNewsletterStockId(value) !== null

/**
 * Where a stock picture and a social icon are, under the admin's public
 * origin. A sent email names these addresses for good, so a file here is
 * never renamed or replaced by a different picture.
 */
export const newsletterStockPath = (stockId: NewsletterStockId, small = false): string => {
  const [industry, slot] = stockId.split('/')
  // A small copy of each picture sits beside it, for a design drawn at a card's size.
  return `/newsletter-stock/${industry}/${small ? 'thumb/' : ''}${slot}.jpg`
}

export const newsletterSocialIconPath = (
  network: NewsletterSocialNetwork,
  tone: 'dark' | 'light',
  shape: NewsletterSocialShape,
): string => `/newsletter-social/${tone}${shape === 'circle' ? '-circle' : ''}/${network}.png`
