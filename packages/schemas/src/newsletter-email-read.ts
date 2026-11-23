import { newsletterBlocks, type NewsletterBlock, type NewsletterEmailDocument } from './newsletter-email.js'
import type { NewsletterPictureRef } from './newsletter-email-primitives.js'
import { newsletterHtmlLinks, newsletterHtmlToText } from './newsletter-email-text.js'
import { NEWSLETTER_SOCIAL_NAMES } from './newsletter-email-vocabulary.js'

/**
 * What an email holds, read without drawing it: its words, the links a
 * recipient can press, the pictures it shows, and what a person should look
 * at before sending. One reading per block kind, so a new kind is counted
 * everywhere the day it is added.
 */

/** The pictures one block shows, a team's or Nessie's own. */
export const newsletterBlockPictures = (entry: NewsletterBlock): NewsletterPictureRef[] => {
  switch (entry.type) {
    case 'Picture': case 'Hero': case 'Quote': case 'Person': case 'Video': case 'Product': return [entry.props]
    case 'Gallery': return entry.props.pictures
    case 'Products': return entry.props.items
    default: return []
  }
}

type Pressed = { label: string; url: string }

/** The addresses one block leads to, each with the words it is on. */
export const newsletterBlockLinks = (entry: NewsletterBlock): Pressed[] => {
  switch (entry.type) {
    case 'Button': return [{ label: entry.props.label, url: entry.props.url }]
    case 'Picture': return [{ label: entry.props.alt, url: entry.props.link }]
    case 'Text': return newsletterHtmlLinks(entry.props.html)
    case 'Social': return entry.props.links.map((link) => ({
      label: link.network === 'website' || link.network === 'email' ? '' : NEWSLETTER_SOCIAL_NAMES[link.network],
      url: link.url,
    }))
    case 'Hero': return [{ label: entry.props.buttonLabel, url: entry.props.buttonUrl }]
    case 'Menu': return entry.props.links
    case 'Video': return [{ label: entry.props.caption || entry.props.alt, url: entry.props.url }]
    case 'Gallery': return entry.props.pictures.map((picture) => ({ label: picture.alt, url: picture.link }))
    case 'Pricing': return entry.props.plans.map((plan) => ({ label: plan.buttonLabel || plan.name, url: plan.buttonUrl }))
    case 'Product': return [{ label: entry.props.buttonLabel || entry.props.name, url: entry.props.buttonUrl }]
    case 'Products':
      return entry.props.items.map((item) => ({ label: item.buttonLabel || item.name, url: item.buttonUrl }))
    default: return []
  }
}

/** The words one block shows a reader, in order. */
export const newsletterBlockWords = (entry: NewsletterBlock): string[] => {
  switch (entry.type) {
    case 'Heading': return [entry.props.text]
    case 'Text': return [newsletterHtmlToText(entry.props.html)]
    case 'Button': return [entry.props.label]
    case 'Hero': return [entry.props.eyebrow ?? '', entry.props.heading, entry.props.text, entry.props.buttonLabel]
    case 'Quote': return [entry.props.text, entry.props.name, entry.props.role]
    case 'Person': return [entry.props.name, entry.props.role, entry.props.text]
    case 'Stat': return [`${entry.props.value} ${entry.props.label}`]
    case 'Badge': return [entry.props.text]
    case 'Menu': return entry.props.links.map((link) => link.label)
    case 'Steps': return entry.props.items.flatMap((item) => [item.title, item.text])
    case 'Table': return [
      ...(entry.props.header ? [`${entry.props.header.label} ${entry.props.header.value}`] : []),
      ...entry.props.rows.map((row) => [row.label, row.value, row.note ?? ''].filter(Boolean).join(' ')),
    ]
    case 'Coupon': return [entry.props.title, entry.props.code, entry.props.note]
    case 'Rating': return [entry.props.text]
    case 'Event': return [`${entry.props.day} ${entry.props.month}`, entry.props.title, entry.props.details]
    case 'Video': return [entry.props.caption]
    case 'Feature': return [entry.props.title, entry.props.text]
    case 'Progress': return [entry.props.label, entry.props.caption]
    case 'Faq': return entry.props.items.flatMap((item) => [item.question, item.answer])
    case 'Price': return [[entry.props.amount, entry.props.note].filter(Boolean).join(' ')]
    case 'Pricing': return entry.props.plans.flatMap((plan) => [plan.name, `${plan.price} ${plan.period}`, plan.features])
    case 'Product': return [entry.props.name, entry.props.price, entry.props.text]
    case 'Products': return entry.props.items.flatMap((item) => [item.name, item.price, item.text])
    default: return []
  }
}

/** The text a recipient reads, in order: what a search and an agent see. */
export const newsletterDocumentText = (document: NewsletterEmailDocument): string =>
  newsletterBlocks(document)
    .flatMap(newsletterBlockWords)
    .filter((text) => text.trim().length > 0)
    .join('\n')
    .trim()

export type NewsletterLink = {
  /** What the report calls it: the button's words, the linked text, or the picture's description. */
  label: string
  url: string
}

/**
 * The links a recipient can press, each address once, in reading order. A
 * campaign's link table is this list fixed at send, and a click names its
 * place in it.
 */
export const newsletterLinks = (document: NewsletterEmailDocument): NewsletterLink[] => {
  const found: NewsletterLink[] = []
  for (const entry of newsletterBlocks(document)) {
    for (const link of newsletterBlockLinks(entry)) {
      const address = link.url.trim()
      if (!/^https?:\/\//i.test(address) || found.some((known) => known.url === address)) continue
      found.push({ label: link.label.trim() || address, url: address })
    }
  }
  return found
}

/** The Documents pictures the email shows, each once. */
export const newsletterPictureIds = (document: NewsletterEmailDocument): string[] => [
  ...new Set(newsletterBlocks(document).flatMap((entry) =>
    newsletterBlockPictures(entry).flatMap((picture) => (picture.pictureId ? [picture.pictureId] : [])))),
]

export const newsletterUsesLogo = (document: NewsletterEmailDocument): boolean =>
  newsletterBlocks(document).some((entry) => entry.type === 'Logo')

/** What a person should look at before sending: blocks that would arrive empty or lead nowhere. */
export const NEWSLETTER_CONTENT_WARNINGS = [
  'buttonWithoutLink', 'pictureMissing', 'emptyText', 'socialWithoutLink',
] as const
export type NewsletterContentWarning = (typeof NEWSLETTER_CONTENT_WARNINGS)[number]

/** The blocks whose picture is the point of them: a portrait beside a quotation may be left out. */
const NEEDS_PICTURE = new Set<NewsletterBlock['type']>(['Picture', 'Hero', 'Video', 'Gallery', 'Product', 'Products'])
/** The blocks whose links are buttons a reader is asked to press. */
const HAS_BUTTONS = new Set<NewsletterBlock['type']>(['Button', 'Hero', 'Menu', 'Video', 'Pricing', 'Product', 'Products'])

export const newsletterContentWarnings = (document: NewsletterEmailDocument): NewsletterContentWarning[] => {
  const all = newsletterBlocks(document)
  const warnings: NewsletterContentWarning[] = []
  const unlinked = (entry: NewsletterBlock) => HAS_BUTTONS.has(entry.type)
    && newsletterBlockLinks(entry).some((link) => link.label.trim() && !link.url.trim())
  if (all.some(unlinked)) warnings.push('buttonWithoutLink')
  const unpictured = (entry: NewsletterBlock) => NEEDS_PICTURE.has(entry.type)
    && newsletterBlockPictures(entry).some((picture) => !picture.pictureId && !picture.stockId)
  if (all.some(unpictured)) warnings.push('pictureMissing')
  if (all.some((entry) => (entry.type === 'Heading' && !entry.props.text.trim())
    || (entry.type === 'Text' && !newsletterHtmlToText(entry.props.html)))) warnings.push('emptyText')
  if (all.some((entry) => entry.type === 'Social' && entry.props.links.some((link) => !link.url.trim()))) {
    warnings.push('socialWithoutLink')
  }
  return warnings
}
