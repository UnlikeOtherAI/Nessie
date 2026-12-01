import {
  instantiateNewsletterDesign,
  type NewsletterBrand,
  type NewsletterDesign,
  type NewsletterDesignEmail,
  type NewsletterStockIndustry,
  type UiLanguage,
} from '@nessie/schemas/newsletter-design'

/**
 * What a person has chosen of a design before starting from it: which of its
 * colour schemes and font pairs, and whose pictures fill it.
 */

/** Whose pictures: an industry's, the team's own, or — until somebody chooses — each design's own best fit. */
export type DesignPictures = NewsletterStockIndustry | 'each' | 'own'

export type DesignChoice = { fonts: number; palette: string; pictures: DesignPictures }

export const firstDesignChoice = (design: NewsletterDesign, pictures: DesignPictures): DesignChoice =>
  ({ fonts: 0, palette: design.palettes[0]?.id ?? '', pictures })

/** The industry that fills a design's places the team's own pictures do not. */
export const designIndustry = (
  design: NewsletterDesign,
  pictures: DesignPictures,
  brand: NewsletterBrand,
): NewsletterStockIndustry =>
  (pictures !== 'each' && pictures !== 'own' ? pictures : brand.industry ?? design.industries[0] ?? 'travel')

/** The email a design becomes for one choice, in the reader's language, with the team's own pages and pictures. */
export const designEmail = (
  design: NewsletterDesign,
  choice: DesignChoice,
  brand: NewsletterBrand,
  language: UiLanguage,
): NewsletterDesignEmail => instantiateNewsletterDesign(design, {
  fonts: choice.fonts,
  industry: designIndustry(design, choice.pictures, brand),
  language,
  palette: choice.palette,
  social: brand.socialLinks,
  ...(choice.pictures === 'own' ? { ownPictures: brand.ownPictures } : {}),
})

/** Whether the team has pictures of its own to show a design with. */
export const hasOwnPictures = (brand: NewsletterBrand): boolean => Object.keys(brand.ownPictures).length > 0

/** Whose pictures a design is shown with until somebody chooses: the team's trade, else each design's own. */
export const defaultDesignPictures = (brand: NewsletterBrand): DesignPictures => brand.industry ?? 'each'

/** A choice of a design asked for by name rather than by pressing: a colour scheme's id, a font pair's index. */
export type DesignRequest = { fonts?: number; palette?: string; pictures?: DesignPictures }

/**
 * The choice a request makes of one design, or why it cannot be made: a
 * scheme or a font pair the design does not have, or the team's own pictures
 * where it has none. Nothing asked for is the store's own first choice.
 */
export const designChoiceFor = (
  design: NewsletterDesign,
  request: DesignRequest,
  brand: NewsletterBrand,
): { choice: DesignChoice; ok: true } | { ok: false; reason: string } => {
  const pictures = request.pictures ?? defaultDesignPictures(brand)
  if (pictures === 'own' && !hasOwnPictures(brand)) {
    return { ok: false, reason: 'the team has no pictures of its own yet; name a trade or "each"' }
  }
  const palette = request.palette ?? design.palettes[0]?.id ?? ''
  if (!design.palettes.some((entry) => entry.id === palette)) {
    return { ok: false, reason: `"${palette}" is not one of ${design.id}'s colour schemes: `
      + design.palettes.map((entry) => entry.id).join(', ') }
  }
  const fonts = request.fonts ?? 0
  if (!Number.isInteger(fonts) || fonts < 0 || fonts >= design.fonts.length) {
    return { ok: false, reason: `${design.id} has font pairs 0 to ${design.fonts.length - 1}` }
  }
  return { choice: { fonts, palette, pictures }, ok: true }
}

/**
 * What a design brings to a campaign besides its email: its subject and
 * preview text, where the campaign has none written yet — so starting from a
 * design never overwrites words somebody chose.
 */
export const designMetaPatch = (
  campaign: { previewText: string; subject: string },
  email: Pick<NewsletterDesignEmail, 'previewText' | 'subject'>,
): { previewText?: string; subject?: string } => ({
  ...(campaign.subject.trim() ? {} : { subject: email.subject }),
  ...(campaign.previewText.trim() ? {} : { previewText: email.previewText }),
})
