import {
  newsletterColumnSides,
  type NewsletterBlock,
  type NewsletterEmailDocument,
  type NewsletterEmailStyle,
} from './newsletter-email.js'
import {
  NEWSLETTER_DARK_TEXT,
  NEWSLETTER_LIGHT_TEXT,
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
 * template ships only when it reports nothing (docs/standards/newsletter.md →
 * "Templates").
 */

export type NewsletterContrastIssue = {
  /** The block, or `footer` for the email's own footer. */
  blockId: string
  background: string
  foreground: string
  /** What the pair must reach: 4.5 for text, 3 for large headings and icons, less for an edge that only has to show. */
  needed: number
  ratio: number
  what: 'button' | 'buttonLabel' | 'divider' | 'footer' | 'heading' | 'icon' | 'link' | 'text'
}

/** Text that is large — 24 pixels, or 18.66 and bold — reads at a lower contrast (WCAG 2.2, 1.4.3). */
const TEXT = 4.5
const LARGE_TEXT = 3
/** A shape that carries no words only has to stand off what it is on. */
const SHAPE = 1.5
const RULE = 1.2

type Where = { style: NewsletterEmailStyle; surface: string; text: string }

const check = (
  issues: NewsletterContrastIssue[],
  blockId: string,
  what: NewsletterContrastIssue['what'],
  foreground: string,
  background: string,
  needed: number,
): void => {
  const ratio = newsletterContrast(foreground, background)
  if (ratio + 1e-9 < needed) {
    issues.push({ background, blockId, foreground, needed, ratio: Math.round(ratio * 100) / 100, what })
  }
}

const auditBlock = (entry: NewsletterBlock, where: Where, issues: NewsletterContrastIssue[]): void => {
  const { style, surface, text } = where
  const id = entry.props.id
  switch (entry.type) {
    case 'Heading':
      check(issues, id, 'heading', entry.props.color ?? text, surface, entry.props.level === 'h3' ? TEXT : LARGE_TEXT)
      return
    case 'Text':
      check(issues, id, 'text', entry.props.color ?? text, surface, TEXT)
      if (/<a\s/i.test(entry.props.html)) check(issues, id, 'link', newsletterLinkColor(style, surface), surface, TEXT)
      return
    case 'Button': {
      const look = newsletterButtonLook(style, surface, entry.props)
      if (look.background) {
        check(issues, id, 'buttonLabel', look.color, look.background, TEXT)
        check(issues, id, 'button', look.background, surface, SHAPE)
      } else {
        check(issues, id, 'buttonLabel', look.color, surface, TEXT)
      }
      return
    }
    case 'Divider':
      check(issues, id, 'divider', newsletterDividerLook(entry.props).color, surface, RULE)
      return
    case 'Social': {
      const tone = newsletterSocialTone(entry.props.tone, surface)
      check(issues, id, 'icon', tone === 'light' ? NEWSLETTER_LIGHT_TEXT : NEWSLETTER_DARK_TEXT, surface, LARGE_TEXT)
      return
    }
    case 'Columns': {
      const inside = entry.props.cellBackground
        ? { style, surface: entry.props.cellBackground, text: newsletterSurfaceTextColor(style, entry.props.cellBackground) }
        : where
      if (entry.props.cellBorder) check(issues, id, 'divider', entry.props.cellBorder, inside.surface, RULE)
      for (const side of newsletterColumnSides(entry.props.layout)) {
        for (const child of entry.props[side]) auditBlock(child, inside, issues)
      }
      return
    }
    case 'Section': {
      const { background } = entry.props
      const inside = { style, surface: background, text: newsletterSurfaceTextColor(style, background) }
      if (entry.props.shape === 'box' && entry.props.border) check(issues, id, 'divider', entry.props.border, surface, RULE)
      for (const child of entry.props.blocks) auditBlock(child, inside, issues)
      return
    }
    case 'Logo': case 'Picture': case 'Spacer':
      return
  }
}

/** Every pair of colours in the email that is harder to see than it should be; none when the email is sound. */
export const auditNewsletterContrast = (document: NewsletterEmailDocument): NewsletterContrastIssue[] => {
  const style = document.root.props
  const issues: NewsletterContrastIssue[] = []
  const card: Where = { style, surface: newsletterCardColor(style), text: style.textColor }
  for (const entry of document.content) auditBlock(entry, card, issues)
  check(issues, 'footer', 'footer', newsletterFooterColor(style), style.backgroundColor, TEXT)
  return issues
}
