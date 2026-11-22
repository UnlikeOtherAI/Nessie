/**
 * The font families the admin serves itself (`admin/public/newsletter-fonts`,
 * written by `scripts/update-newsletter-design-fonts.mjs`): every family a
 * design names. The admin's content policy loads no font from another origin,
 * so a preview shows a design's own fonts only through these copies; an email
 * that is sent links Google Fonts as before.
 */
import { NEWSLETTER_HOSTED_FONT_FAMILIES } from './hosted-font-families'

const HOSTED = new Set<string>(NEWSLETTER_HOSTED_FONT_FAMILIES)

export const hostedFontSlug = (family: string): string => family.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')

/** The admin's own stylesheet for a family, or null for one it does not serve. */
export const hostedFontHref = (family: string, origin = window.location.origin): string | null =>
  (HOSTED.has(family) ? `${origin}/newsletter-fonts/${hostedFontSlug(family)}.css` : null)

/** Loads families into the admin's own page, for a control that shows a font outside a preview's frame. */
export const loadHostedFonts = (families: readonly string[]): void => {
  for (const family of families) {
    const href = hostedFontHref(family)
    if (!href || document.head.querySelector(`link[data-newsletter-font="${hostedFontSlug(family)}"]`)) continue
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = href
    link.dataset['newsletterFont'] = hostedFontSlug(family)
    document.head.append(link)
  }
}
