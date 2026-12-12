import { NEWSLETTER_BLOCK_TYPES, type NewsletterBlockType } from '@nessie/schemas'

import type { IconName } from '../../../../primitives/icons'

/**
 * The thirty-one blocks as a person finds them: grouped by what they are for,
 * each with its own icon and the catalog key its name and help line are read
 * under (`builder.blocks.<key>`).
 */

export const BLOCK_GROUPS = ['write', 'arrange', 'showcase', 'people', 'information', 'shop'] as const
export type BlockGroup = (typeof BLOCK_GROUPS)[number]

type Entry = { group: BlockGroup; icon: IconName; key: string }

export const BLOCK_CATALOGUE: Record<NewsletterBlockType, Entry> = {
  Heading: { group: 'write', icon: 'heading', key: 'heading' },
  Text: { group: 'write', icon: 'textBlock', key: 'text' },
  Picture: { group: 'write', icon: 'image', key: 'image' },
  Button: { group: 'write', icon: 'button', key: 'button' },
  Logo: { group: 'write', icon: 'team', key: 'logo' },
  Social: { group: 'write', icon: 'share', key: 'social' },
  Section: { group: 'arrange', icon: 'rows', key: 'section' },
  Card: { group: 'arrange', icon: 'note', key: 'card' },
  Columns: { group: 'arrange', icon: 'columns', key: 'columns' },
  Divider: { group: 'arrange', icon: 'minus', key: 'divider' },
  Spacer: { group: 'arrange', icon: 'spacer', key: 'spacer' },
  Hero: { group: 'showcase', icon: 'sparkles', key: 'hero' },
  Gallery: { group: 'showcase', icon: 'fileImage', key: 'gallery' },
  Video: { group: 'showcase', icon: 'play', key: 'video' },
  Feature: { group: 'showcase', icon: 'zap', key: 'feature' },
  Badge: { group: 'showcase', icon: 'bookmark', key: 'badge' },
  Quote: { group: 'people', icon: 'message', key: 'quote' },
  Person: { group: 'people', icon: 'person', key: 'person' },
  Rating: { group: 'people', icon: 'star', key: 'rating' },
  Stat: { group: 'people', icon: 'trendingUp', key: 'stat' },
  Steps: { group: 'information', icon: 'checklist', key: 'steps' },
  Table: { group: 'information', icon: 'spreadsheet', key: 'table' },
  Faq: { group: 'information', icon: 'circleHelp', key: 'faq' },
  Event: { group: 'information', icon: 'calendar', key: 'event' },
  Progress: { group: 'information', icon: 'gauge', key: 'progress' },
  Menu: { group: 'information', icon: 'list', key: 'menu' },
  Product: { group: 'shop', icon: 'packageCheck', key: 'product' },
  Products: { group: 'shop', icon: 'layers', key: 'products' },
  Price: { group: 'shop', icon: 'credits', key: 'price' },
  Pricing: { group: 'shop', icon: 'pricing', key: 'pricing' },
  Coupon: { group: 'shop', icon: 'hash', key: 'coupon' },
}

/** The catalog key of each block's name and help line. */
export const BLOCK_KEYS = Object.fromEntries(NEWSLETTER_BLOCK_TYPES.map((type) =>
  [type, BLOCK_CATALOGUE[type].key])) as Record<NewsletterBlockType, string>

/** The blocks of a group in the order the list shows them. */
export const blocksIn = (group: BlockGroup): NewsletterBlockType[] =>
  (Object.keys(BLOCK_CATALOGUE) as NewsletterBlockType[]).filter((type) => BLOCK_CATALOGUE[type].group === group)
