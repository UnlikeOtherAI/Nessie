import {
  newsletterColumnSides,
  type NewsletterBlock,
  type NewsletterEmailDocument,
  type NewsletterEmailStyle,
} from './newsletter-email.js'
import {
  NEWSLETTER_ELEMENT_METRICS,
  NEWSLETTER_HERO_BASE,
  NEWSLETTER_HERO_INK,
  newsletterHeroShade,
} from './newsletter-email-elements-render.js'
import {
  NEWSLETTER_DARK_TEXT,
  NEWSLETTER_LIGHT_TEXT,
  mixNewsletterColors,
  newsletterAccentOn,
  newsletterButtonLook,
  newsletterCardColor,
  newsletterContrast,
  newsletterDividerLook,
  newsletterFooterColor,
  newsletterLinkColor,
  newsletterSocialTone,
  newsletterSurfaceTextColor,
} from './newsletter-email-look.js'

/**
 * Whether everything in an email can be seen: each piece of text against what
 * it sits on, each button against its band, each rule against its background.
 * The colours are the ones the sent email is drawn in
 * (`newsletter-email-look.ts`), so what this passes is what arrives. A
 * design ships only when it reports nothing (docs/standards/newsletter.md →
 * "Designs").
 */

export type NewsletterContrastIssue = {
  /** The block, or `footer` for the email's own footer. */
  blockId: string
  background: string
  foreground: string
  /** What the pair must reach: 4.5 for text, 3 for large headings and marks, less for an edge that only has to show. */
  needed: number
  ratio: number
  what: 'button' | 'buttonLabel' | 'divider' | 'footer' | 'heading' | 'icon' | 'link' | 'mark' | 'text'
}

/** Text that is large — 24 pixels, or 18.66 and bold — reads at a lower contrast (WCAG 2.2, 1.4.3). */
const TEXT = 4.5
const LARGE_TEXT = 3
/** A shape that carries no words only has to stand off what it is on. */
const SHAPE = 1.5
const RULE = 1.2

type Where = { style: NewsletterEmailStyle; surface: string; text: string }

const on = (where: Where, surface: string): Where =>
  ({ style: where.style, surface, text: newsletterSurfaceTextColor(where.style, surface) })

const auditBlock = (entry: NewsletterBlock, where: Where, issues: NewsletterContrastIssue[]): void => {
  const { style, surface, text } = where
  const check = (what: NewsletterContrastIssue['what'], foreground: string, background: string, needed: number): void => {
    const ratio = newsletterContrast(foreground, background)
    if (ratio + 1e-9 < needed) {
      const rounded = Math.round(ratio * 100) / 100
      issues.push({ background, blockId: entry.props.id, foreground, needed, ratio: rounded, what })
    }
  }
  const accent = (own: string | undefined, at: Where, needed = SHAPE) =>
    own ?? newsletterAccentOn(style, at.surface, at.text, needed)
  switch (entry.type) {
    case 'Heading':
      check('heading', entry.props.color ?? text, surface, entry.props.level === 'h3' ? TEXT : LARGE_TEXT)
      return
    case 'Text':
      check('text', entry.props.color ?? text, surface, TEXT)
      if (/<a\s/i.test(entry.props.html)) check('link', newsletterLinkColor(style, surface), surface, TEXT)
      return
    case 'Button': {
      const look = newsletterButtonLook(style, surface, entry.props)
      if (look.background) {
        check('buttonLabel', look.color, look.background, TEXT)
        check('button', look.background, surface, SHAPE)
      } else {
        check('buttonLabel', look.color, surface, TEXT)
      }
      return
    }
    case 'Divider':
      check('divider', newsletterDividerLook(entry.props).color, surface, RULE)
      return
    case 'Social': {
      const tone = newsletterSocialTone(entry.props.tone, surface)
      check('icon', tone === 'light' ? NEWSLETTER_LIGHT_TEXT : NEWSLETTER_DARK_TEXT, surface, LARGE_TEXT)
      return
    }
    case 'Columns': {
      const inside = entry.props.cellBackground ? on(where, entry.props.cellBackground) : where
      if (entry.props.cellBorder) check('divider', entry.props.cellBorder, inside.surface, RULE)
      for (const side of newsletterColumnSides(entry.props.layout)) {
        for (const child of entry.props[side]) auditBlock(child, inside, issues)
      }
      return
    }
    case 'Section': case 'Card': {
      const inside = entry.props.background ? on(where, entry.props.background) : where
      const outlined = entry.type === 'Card' || entry.props.shape === 'box'
      if (outlined && entry.props.border) check('divider', entry.props.border, surface, RULE)
      for (const child of entry.props.blocks) auditBlock(child, inside, issues)
      return
    }
    case 'Hero': {
      // The veil over the least helpful picture there could be: white under white words, black under dark ones.
      const shade = newsletterHeroShade(entry.props.shade, surface)
      const ink = NEWSLETTER_HERO_INK[shade]
      const veil = NEWSLETTER_ELEMENT_METRICS.hero.veil[entry.props.strength ?? 'md']
      const worst = shade === 'dark'
        ? mixNewsletterColors('#ffffff', NEWSLETTER_HERO_BASE.dark, veil) : mixNewsletterColors('#000000', '#ffffff', veil)
      if (entry.props.heading.trim()) check('heading', ink, worst, LARGE_TEXT)
      if (entry.props.text.trim() || entry.props.eyebrow?.trim()) check('text', ink, worst, TEXT)
      return
    }
    case 'Stat':
      if (entry.props.color) check('heading', entry.props.color, surface, LARGE_TEXT)
      return
    case 'Badge': {
      const outline = entry.props.look === 'outline'
      check(outline ? 'text' : 'mark', accent(entry.props.color, where, outline ? TEXT : SHAPE), surface, outline ? TEXT : SHAPE)
      return
    }
    case 'Menu':
      if (entry.props.color) check('text', entry.props.color, surface, TEXT)
      return
    case 'Steps': case 'Event': case 'Progress':
      check('mark', accent(entry.props.color, where), surface, SHAPE)
      return
    case 'Coupon': {
      const inside = entry.props.background ? on(where, entry.props.background) : where
      check('heading', accent(entry.props.color, inside, LARGE_TEXT), inside.surface, LARGE_TEXT)
      return
    }
    case 'Rating':
      check('mark', accent(entry.props.color, where, LARGE_TEXT), surface, LARGE_TEXT)
      return
    case 'Quote':
      if (entry.props.markColor) {
        check('mark', entry.props.markColor, entry.props.background ?? surface, SHAPE)
      }
      return
    case 'Price':
      if (entry.props.color) check('heading', entry.props.color, surface, LARGE_TEXT)
      return
    case 'Pricing':
      check('text', accent(entry.props.color, where, LARGE_TEXT), surface, LARGE_TEXT)
      return
    default:
      return
  }
}

/** Every pair of colours in the email that is harder to see than it should be; none when the email is sound. */
export const auditNewsletterContrast = (document: NewsletterEmailDocument): NewsletterContrastIssue[] => {
  const style = document.root.props
  const issues: NewsletterContrastIssue[] = []
  const card: Where = { style, surface: newsletterCardColor(style), text: style.textColor }
  for (const entry of document.content) auditBlock(entry, card, issues)
  const footer = newsletterFooterColor(style)
  const ratio = newsletterContrast(footer, style.backgroundColor)
  if (ratio + 1e-9 < TEXT) {
    issues.push({
      background: style.backgroundColor, blockId: 'footer', foreground: footer, needed: TEXT,
      ratio: Math.round(ratio * 100) / 100, what: 'footer',
    })
  }
  return issues
}
