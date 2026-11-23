import {
  NEWSLETTER_EMAIL_METRICS as M,
  type NewsletterBlock,
  type NewsletterEmailStyle,
} from './newsletter-email.js'
import type {
  NewsletterHeadingLevel,
  NewsletterPictureCorners,
  NewsletterSocialTone,
} from './newsletter-email-vocabulary.js'

/**
 * How a block looks where it sits: the one place the sent email
 * (`renderNewsletterHtml`), the builder's canvas and the contrast check read
 * a colour or a size from, so the three never disagree. A colour nobody chose
 * is worked out from what the block sits on (`surface`), so text and buttons
 * stay readable on any band without a second setting.
 */

const clampByte = (value: number) => Math.max(0, Math.min(255, Math.round(value)))
const channels = (hex: string): [number, number, number] => [
  Number.parseInt(hex.slice(1, 3), 16), Number.parseInt(hex.slice(3, 5), 16), Number.parseInt(hex.slice(5, 7), 16),
]

/** A colour part of the way from one to another: mail apps do not all honour opacity. */
export const mixNewsletterColors = (from: string, to: string, share: number): string =>
  `#${channels(from).map((value, index) =>
    clampByte(value + ((channels(to)[index] ?? value) - value) * share).toString(16).padStart(2, '0')).join('')}`

export const newsletterLuminance = (hex: string): number => {
  const [red, green, blue] = channels(hex).map((value) => {
    const share = value / 255
    return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * (red ?? 0) + 0.7152 * (green ?? 0) + 0.0722 * (blue ?? 0)
}

/** The WCAG contrast of two colours: 1 is none, 21 is black on white. */
export const newsletterContrast = (one: string, other: string): number => {
  const [light, dark] = [newsletterLuminance(one), newsletterLuminance(other)].sort((left, right) => right - left)
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05)
}

export const NEWSLETTER_LIGHT_TEXT = '#ffffff'
export const NEWSLETTER_DARK_TEXT = '#111827'

/** White or near-black, whichever reads better on a colour. */
export const newsletterReadableOn = (surface: string): string =>
  (newsletterContrast(NEWSLETTER_LIGHT_TEXT, surface) >= newsletterContrast(NEWSLETTER_DARK_TEXT, surface)
    ? NEWSLETTER_LIGHT_TEXT : NEWSLETTER_DARK_TEXT)

/** A filled button's label: white or near-black, whichever reads better on the button. */
export const newsletterButtonTextColor = (button: string): string => newsletterReadableOn(button)

/** Text one step quieter than `text` — a role, a note, a caption — while that is still easy to read. */
export const newsletterQuietColor = (text: string, surface: string): string => {
  const quiet = mixNewsletterColors(text, surface, 0.35)
  return newsletterContrast(quiet, surface) >= 4.5 ? quiet : text
}

/** A hairline or a track on a surface: the text's colour, most of the way to the surface. */
export const newsletterFaintColor = (text: string, surface: string, share = 0.85): string =>
  mixNewsletterColors(text, surface, share)

/**
 * The accent for a shape or large mark on a surface — a badge, a step's
 * number, a row of stars: the accent while it stands off the surface by
 * `needed`, else the text's colour.
 */
export const newsletterAccentOn = (style: NewsletterEmailStyle, surface: string, text: string, needed = 1.5): string =>
  (newsletterContrast(style.accentColor, surface) >= needed ? style.accentColor : text)

/** The card the email is written on: white until the style says otherwise. */
export const newsletterCardColor = (style: NewsletterEmailStyle): string => style.cardColor ?? '#ffffff'

/**
 * The text colour on a surface — the card, a band, a box, a column drawn as a
 * card: the email's own while it reads there, else white or near-black.
 * Nobody has to pick a second text colour for a dark band.
 */
export const newsletterSurfaceTextColor = (style: NewsletterEmailStyle, surface: string): string =>
  (newsletterContrast(style.textColor, surface) >= 4.5 ? style.textColor : newsletterReadableOn(surface))

/** The same rule under the name it had when a band was the only other surface. */
export const newsletterBandTextColor = newsletterSurfaceTextColor

/** A link's colour: the accent while it can be read where it is, else the text's own (a link is underlined). */
export const newsletterLinkColor = (style: NewsletterEmailStyle, surface: string): string =>
  (newsletterContrast(style.accentColor, surface) >= 3 ? style.accentColor : newsletterSurfaceTextColor(style, surface))

/**
 * The footer's quieter text: what reads on the page, most of the way to full
 * strength — and at full strength on a page where the quieter one would be
 * hard to read.
 */
export const newsletterFooterColor = (style: NewsletterEmailStyle): string => {
  const full = newsletterSurfaceTextColor(style, style.backgroundColor)
  const quiet = mixNewsletterColors(full, style.backgroundColor, 0.35)
  return newsletterContrast(quiet, style.backgroundColor) >= 4.5 ? quiet : full
}

type ButtonProps = Pick<Extract<NewsletterBlock, { type: 'Button' }>['props'], 'color' | 'look' | 'size' | 'width'>

export type NewsletterButtonLookResolved = {
  /** Null for an outlined button, which shows what it sits on. */
  background: string | null
  border: string | null
  color: string
  fontSize: number
  full: boolean
  paddingX: number
  paddingY: number
  radius: number
}

/**
 * A button as it is drawn. Its colour is its own, else the accent — unless
 * the accent is what it sits on, where it takes the text's colour instead of
 * vanishing into the band.
 */
export const newsletterButtonLook = (
  style: NewsletterEmailStyle,
  surface: string,
  props: ButtonProps,
): NewsletterButtonLookResolved => {
  const colour = props.color
    ?? (newsletterContrast(style.accentColor, surface) >= 1.3
      ? style.accentColor : newsletterSurfaceTextColor(style, surface))
  const size = M.button.sizes[props.size ?? 'md']
  const shared = { ...size, full: props.width === 'full', radius: M.button.radii[style.buttonShape ?? 'rounded'] }
  return props.look === 'outline'
    ? { ...shared, background: null, border: colour, color: colour }
    : { ...shared, background: colour, border: null, color: newsletterButtonTextColor(colour) }
}

/** The tag and the type a heading is set in: a display heading is the email's title, larger. */
export const newsletterHeadingType = (level: NewsletterHeadingLevel): {
  fontSize: number
  lineHeight: number
  tag: 'h1' | 'h2' | 'h3'
} => ({ ...M.heading[level], tag: level === 'display' || level === 'giant' ? 'h1' : level })

type SectionProps = Pick<Extract<NewsletterBlock, { type: 'Section' }>['props'], 'padding' | 'shape'>

/** A Section's space around what it holds: none at all lets a picture meet the edges. */
export const newsletterSectionSpace = (props: SectionProps): { box: boolean; paddingX: number; paddingY: number } => {
  const box = props.shape === 'box'
  const none = props.padding === 'none'
  return {
    box,
    paddingX: none ? 0 : box ? M.box.paddingX : M.cardPadding,
    paddingY: props.padding ? M.band.padding[props.padding] : M.band.paddingY,
  }
}

/** A picture's corners in pixels; one that fills a band with no space of its own is square unless told otherwise. */
export const newsletterPictureRadius = (corners: NewsletterPictureCorners | undefined, flush: boolean): number =>
  (corners === 'circle' ? 9999 : corners === 'square' || (corners === undefined && flush) ? 0 : M.pictureRadius)

/** The icons' tone: the one asked for, else the one that reads on what they sit on. */
export const newsletterSocialTone = (tone: NewsletterSocialTone | undefined, surface: string): 'dark' | 'light' =>
  (tone === 'dark' || tone === 'light' ? tone
    : newsletterReadableOn(surface) === NEWSLETTER_LIGHT_TEXT ? 'light' : 'dark')

export const NEWSLETTER_DEFAULT_DIVIDER = '#d9dce1'

type DividerProps = Pick<Extract<NewsletterBlock, { type: 'Divider' }>['props'], 'color' | 'thickness' | 'width'>

/** A rule's colour, weight and length; `width` is a share of the room, or a fixed short stroke. */
export const newsletterDividerLook = (props: DividerProps): { color: string; thickness: number; width: string } => ({
  color: props.color ?? NEWSLETTER_DEFAULT_DIVIDER,
  thickness: M.divider.thickness[props.thickness ?? 'sm'],
  width: props.width === 'short' ? `${M.divider.short}px` : props.width === 'half' ? '50%' : '100%',
})
