import { GOOGLE_FONT_CATALOG_PACKED, GOOGLE_FONT_CATEGORIES } from './newsletter-font-catalog.js'

/**
 * The fonts a newsletter can be set in: every family Google Fonts serves, each
 * with the system stack a mail app falls back to where it will not load a web
 * font (Gmail and Outlook on Windows do not; Apple Mail and most phones do).
 * The builder's picker, the canvas and the sent email all read one catalogue
 * (docs/standards/newsletter.md → "Fonts").
 */

/** The kinds Google sorts its families into, in the order a picker lists them. */
export const NEWSLETTER_FONT_CATEGORIES = GOOGLE_FONT_CATEGORIES
export type NewsletterFontCategory = (typeof GOOGLE_FONT_CATEGORIES)[number]

export type NewsletterFont = {
  category: NewsletterFontCategory
  family: string
  /** Whether the family has a bold face; without one a mail app thickens the regular. */
  hasBold: boolean
}

export const NEWSLETTER_DEFAULT_FONT = 'Inter'

const FALLBACKS: Record<NewsletterFontCategory, string> = {
  display: 'Impact, "Arial Black", sans-serif',
  handwriting: '"Brush Script MT", "Segoe Script", cursive',
  monospace: 'Menlo, Consolas, "Courier New", monospace',
  'sans-serif': 'Helvetica, Arial, "Segoe UI", sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
}

const unpack = (): { byFamily: Map<string, NewsletterFont>; fonts: NewsletterFont[] } => {
  const fonts = GOOGLE_FONT_CATALOG_PACKED.split(';').map((entry): NewsletterFont => {
    const [family = '', category = '0', bold = '0'] = entry.split('|')
    return { category: GOOGLE_FONT_CATEGORIES[Number(category)] ?? 'sans-serif', family, hasBold: bold === '1' }
  })
  return { byFamily: new Map(fonts.map((font) => [font.family, font])), fonts }
}

// Unpacked on first use and kept: the catalogue is a constant of the build.
const catalogue: { value: ReturnType<typeof unpack> | null } = { value: null }
const read = () => (catalogue.value ??= unpack())

/** Every family, most used first. */
export const newsletterFonts = (): readonly NewsletterFont[] => read().fonts

export const findNewsletterFont = (family: string): NewsletterFont | null => read().byFamily.get(family) ?? null

/** The CSS the email is set in: the family first, then what a reader without it sees. */
export const newsletterFontStack = (family: string): string => {
  const font = findNewsletterFont(family)
  const fallback = FALLBACKS[font?.category ?? 'sans-serif']
  return font ? `"${font.family}", ${fallback}` : fallback
}

/** The system fallback alone: what Gmail and Outlook show, and what Outlook must be told to use. */
export const newsletterFontFallback = (family: string): string =>
  FALLBACKS[findNewsletterFont(family)?.category ?? 'sans-serif']

/** The fallback's first name, in words a person can read. */
export const newsletterFontFallbackName = (family: string): string =>
  (newsletterFontFallback(family).split(',')[0] ?? '').replaceAll('"', '').trim()

/**
 * The stylesheet that loads a family, for the canvas and the readers that take
 * web fonts; null for a family the catalogue does not hold. Bold is asked for
 * only where the family has it, because Google refuses a weight it lacks.
 */
export const newsletterFontHref = (family: string): string | null => {
  const font = findNewsletterFont(family)
  if (!font) return null
  const name = encodeURIComponent(font.family).replaceAll('%20', '+')
  return `https://fonts.googleapis.com/css2?family=${name}${font.hasBold ? ':wght@400;700' : ''}&display=swap`
}

/** A plain contains match over the family and its category. */
export const matchesNewsletterFontSearch = (font: NewsletterFont, query: string): boolean => {
  const needle = query.trim().toLocaleLowerCase()
  return !needle || font.family.toLocaleLowerCase().includes(needle) || font.category.includes(needle)
}
