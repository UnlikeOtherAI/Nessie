import {
  instantiateNewsletterDesign,
  type NewsletterBrand,
  type NewsletterDesign,
  type NewsletterDesignEmail,
  type NewsletterStockIndustry,
  type UiLanguage,
} from '@nessie/schemas'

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
