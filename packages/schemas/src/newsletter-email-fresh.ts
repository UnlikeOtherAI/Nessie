import type { NewsletterBlock, NewsletterSocialLink } from './newsletter-email.js'
import { escapeNewsletterHtml } from './newsletter-email-text.js'
import type { NewsletterBlockType } from './newsletter-email-vocabulary.js'

/**
 * A new block of each kind, as it lands on the canvas: the settings nobody has
 * chosen yet, and words a first-time person can replace.
 */

/** A block id no other block in any document will share. */
export const newNewsletterBlockId = (type: NewsletterBlockType): string =>
  `${type}-${globalThis.crypto.randomUUID()}`

/** The words a fresh block starts with, in the reader's language. */
export type NewsletterBlockPlaceholders = {
  answer: string
  button: string
  /** A short line under or beside something: a note, a period, a place. */
  caption: string
  heading: string
  /** One or two words naming something: a row, a link, a plan. */
  label: string
  /** A month as a calendar leaf shows it. */
  month: string
  name: string
  question: string
  role: string
  text: string
}

/** What a new Social block shows until its addresses are written. */
export const NEWSLETTER_NEW_SOCIAL_LINKS: readonly NewsletterSocialLink[] = [
  { network: 'facebook', url: '' }, { network: 'instagram', url: '' }, { network: 'linkedin', url: '' },
]

/** A new Section's band: a quiet grey that reads as a band behind any text colour. */
export const NEWSLETTER_DEFAULT_BAND = '#e4e9f0'

const NO_PICTURE = { pictureId: null }

/** A fresh block of a kind, with the words a first-time person can replace. */
export const newNewsletterBlock = (type: NewsletterBlockType, words: NewsletterBlockPlaceholders): NewsletterBlock => {
  const id = newNewsletterBlockId(type)
  const product = () => ({
    ...NO_PICTURE, alt: '', buttonLabel: words.button, buttonUrl: '', name: words.heading, price: '29', text: words.text, was: '',
  })
  const plan = (featured: boolean) => ({
    buttonLabel: words.button, buttonUrl: '', features: words.text, name: words.label, period: words.caption, price: '29',
    ...(featured ? { featured } : {}),
  })
  switch (type) {
    case 'Logo': return { props: { align: 'left', id, size: 'md' }, type }
    case 'Heading': return { props: { align: 'left', id, level: 'h1', text: words.heading }, type }
    case 'Text': return { props: { html: `<p>${escapeNewsletterHtml(words.text)}</p>`, id }, type }
    case 'Picture': return { props: { align: 'center', alt: '', id, link: '', ...NO_PICTURE, width: 'full' }, type }
    case 'Button': return { props: { align: 'center', id, label: words.button, url: '' }, type }
    case 'Social':
      return { props: { align: 'center', id, links: NEWSLETTER_NEW_SOCIAL_LINKS.map((link) => ({ ...link })) }, type }
    case 'Columns': return { props: { id, layout: 'equal', left: [], middle: [], middleRight: [], right: [] }, type }
    case 'Section': return { props: { background: NEWSLETTER_DEFAULT_BAND, blocks: [], id }, type }
    case 'Card': return { props: { background: NEWSLETTER_DEFAULT_BAND, blocks: [], id }, type }
    case 'Divider': return { props: { id }, type }
    case 'Spacer': return { props: { height: 'md', id }, type }
    case 'Hero': return {
      props: {
        ...NO_PICTURE, align: 'center', alt: '', buttonLabel: words.button, buttonUrl: '', heading: words.heading, height: 'md',
        id, shade: 'dark', text: words.text,
      },
      type,
    }
    case 'Quote': return { props: { ...NO_PICTURE, align: 'left', id, name: words.name, role: words.role, text: words.text }, type }
    case 'Person': return {
      props: { ...NO_PICTURE, align: 'left', id, layout: 'side', name: words.name, role: words.role, text: words.text }, type,
    }
    case 'Stat': return { props: { align: 'center', id, label: words.label, value: '100' }, type }
    case 'Badge': return { props: { align: 'left', id, text: words.label }, type }
    case 'Menu': return { props: { align: 'center', id, links: [1, 2, 3].map(() => ({ label: words.label, url: '' })) }, type }
    case 'Steps': return {
      props: { id, items: [1, 2, 3].map(() => ({ text: words.text, title: words.heading })), marker: 'number' }, type,
    }
    case 'Table': return { props: { id, rows: [1, 2, 3].map(() => ({ label: words.label, value: '10' })) }, type }
    case 'Coupon': return { props: { align: 'center', code: 'WELCOME10', id, note: words.caption, title: words.heading }, type }
    case 'Rating': return { props: { align: 'center', id, stars: 5, text: words.caption }, type }
    case 'Event': return { props: { day: '15', details: words.caption, id, month: words.month, title: words.heading }, type }
    case 'Gallery': return {
      props: { id, layout: 'row', pictures: [1, 2, 3].map(() => ({ ...NO_PICTURE, alt: '', link: '' })) }, type,
    }
    case 'Video': return { props: { ...NO_PICTURE, alt: '', caption: '', id, url: '' }, type }
    case 'Feature': return {
      props: { align: 'left', icon: '★', id, layout: 'side', text: words.text, title: words.heading }, type,
    }
    case 'Progress': return { props: { caption: words.caption, id, label: words.label, value: 60 }, type }
    case 'Faq': return { props: { id, items: [1, 2].map(() => ({ answer: words.answer, question: words.question })) }, type }
    case 'Price': return { props: { align: 'left', amount: '29', id, note: words.caption, was: '' }, type }
    case 'Pricing': return { props: { id, plans: [plan(false), plan(true)] }, type }
    case 'Product': return { props: { ...product(), id, layout: 'stacked' }, type }
    case 'Products': return { props: { id, items: [product(), product()], perRow: 2 }, type }
  }
}
