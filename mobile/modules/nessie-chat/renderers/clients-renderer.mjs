import { renderContactFormPreviewDocument, renderContactFormEmbedCode, renderContactFormAssistantBrief, contactFormPageUrl } from '../../../../packages/schemas/src/contact-form-render'
import { renderNewsletterSignupPreviewDocument, renderNewsletterSignupEmbedCode, renderNewsletterSignupAssistantBrief, newsletterSignupPageUrl } from '../../../../packages/schemas/src/newsletter-signup-render'
import { newsletterEmailCanvas } from '../../../../packages/schemas/src/newsletter-email-canvas'
import { newNewsletterBlock } from '../../../../packages/schemas/src/newsletter-email-fresh'
import { NEWSLETTER_STOCK_INDUSTRIES, NEWSLETTER_STOCK_SLOT_IDS } from '../../../../packages/schemas/src/newsletter-stock'
import { NEWSLETTER_FONT_CATEGORIES, newsletterFontFallbackName, newsletterFonts } from '../../../../packages/schemas/src/newsletter-fonts'
import { BLOCK_SETTINGS, CHOICES } from '../../../../admin/src/components/features/comms/newsletter/builder/block-settings'
import { layoutDocument, LAYOUT_IDS } from '../../../../admin/src/components/features/comms/newsletter/email/layouts'
import { presetDocument, PRESET_IDS } from '../../../../admin/src/components/features/comms/newsletter/email/presets'
import designs from 'native-design-catalogue'
import { designEmail } from '../../../../packages/newsletter-designs/src/choice'
import { newsletterDesignListing, newsletterDesignMatches } from '../../../../packages/newsletter-designs/src/listing'
import { NEWSLETTER_DESIGN_CATEGORIES } from '../../../../packages/schemas/src/newsletter-design'
import { applyNewsletterDesignerOperation, NewsletterDesignerOperationSchema } from '../../../../packages/schemas/src/newsletter-designer-operations'

export function contact(form, origins) {
  return { preview: renderContactFormPreviewDocument(form, origins), embedCode: renderContactFormEmbedCode(form, origins),
    assistantBrief: renderContactFormAssistantBrief(form, origins), pageURL: contactFormPageUrl(origins, form.id) }
}

export function signup(form, origins) {
  return { preview: renderNewsletterSignupPreviewDocument(form, origins), embedCode: renderNewsletterSignupEmbedCode(form, origins),
    assistantBrief: renderNewsletterSignupAssistantBrief(form, origins), pageURL: newsletterSignupPageUrl(origins, form.id) }
}

// The email as the native canvas draws it: `NessieEmailCanvas` in packages/mobile-ui takes this shape.
export function emailCanvas(document, input) {
  return newsletterEmailCanvas(document, input)
}

export { newNewsletterBlock, layoutDocument, presetDocument }
export function designList(language) {
  return designs.map(({ id, category, copy, industries, palettes, fonts }) => ({
    id, category, name: copy[language].name, summary: copy[language].summary, industries,
    palettes: palettes.map(palette => palette.id), fonts: fonts.map(pair => pair.heading + ' / ' + pair.body),
  }))
}
// A search reads each design's words in every language, as the web's store does.
export function designSearch(query) {
  return designs.filter(item => newsletterDesignMatches(newsletterDesignListing(item), query)).map(item => item.id)
}
export function design(id, choice, brand, language) {
  return designEmail(designs.find(item => item.id === id), choice, brand, language)
}
export function designerChange(state, change) {
  const result = NewsletterDesignerOperationSchema.safeParse(change)
  return result.success ? applyNewsletterDesignerOperation(state, result.data) : { ok: false, reason: result.error.message }
}
export function catalogue() {
  return { settings: BLOCK_SETTINGS, choices: CHOICES, layouts: LAYOUT_IDS, presets: PRESET_IDS,
    industries: NEWSLETTER_STOCK_INDUSTRIES, slots: NEWSLETTER_STOCK_SLOT_IDS,
    designCategories: NEWSLETTER_DESIGN_CATEGORIES, fontCategories: NEWSLETTER_FONT_CATEGORIES,
    fonts: newsletterFonts().map(({ family, category }) =>
      ({ family, category, fallback: newsletterFontFallbackName(family) })) }
}
