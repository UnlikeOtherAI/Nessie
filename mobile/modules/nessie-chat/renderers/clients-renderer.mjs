import { renderContactFormPreviewDocument, renderContactFormEmbedCode, renderContactFormAssistantBrief, contactFormPageUrl } from '../../../../packages/schemas/src/contact-form-render'
import { renderNewsletterSignupPreviewDocument, renderNewsletterSignupEmbedCode, renderNewsletterSignupAssistantBrief, newsletterSignupPageUrl } from '../../../../packages/schemas/src/newsletter-signup-render'
import { renderNewsletterHtml, newsletterPreviewContext } from '../../../../packages/schemas/src/newsletter-email-render'
import { newNewsletterBlock } from '../../../../packages/schemas/src/newsletter-email-fresh'
import { NEWSLETTER_STOCK_INDUSTRIES, NEWSLETTER_STOCK_SLOT_IDS } from '../../../../packages/schemas/src/newsletter-stock'
import { newsletterFonts } from '../../../../packages/schemas/src/newsletter-fonts'
import { BLOCK_SETTINGS, CHOICES } from '../../../../admin/src/components/features/comms/newsletter/builder/block-settings'
import { layoutDocument, LAYOUT_IDS } from '../../../../admin/src/components/features/comms/newsletter/email/layouts'
import { presetDocument, PRESET_IDS } from '../../../../admin/src/components/features/comms/newsletter/email/presets'
import designs from 'native-design-catalogue'
import { designEmail } from '../../../../packages/newsletter-designs/src/choice'
import { applyNewsletterDesignerOperation, NewsletterDesignerOperationSchema } from '../../../../packages/schemas/src/newsletter-designer-operations'

export function contact(form, origins) {
  return { preview: renderContactFormPreviewDocument(form, origins), embedCode: renderContactFormEmbedCode(form, origins),
    assistantBrief: renderContactFormAssistantBrief(form, origins), pageURL: contactFormPageUrl(origins, form.id) }
}

export function signup(form, origins) {
  return { preview: renderNewsletterSignupPreviewDocument(form, origins), embedCode: renderNewsletterSignupEmbedCode(form, origins),
    assistantBrief: renderNewsletterSignupAssistantBrief(form, origins), pageURL: newsletterSignupPageUrl(origins, form.id) }
}

export function email(document, context) {
  const { pictures = {}, stock = {}, ...rest } = context
  const html = renderNewsletterHtml(document, newsletterPreviewContext({ ...rest, assetOrigin: 'https://assets.invalid',
    pictureUrl: id => pictures[id] ?? null }))
  return html.replace(/https:\/\/assets\.invalid\/newsletter-stock\/([A-Za-z0-9/-]+)\.jpg/g,
    (_, id) => stock[id] ?? '')
}

export { newNewsletterBlock, layoutDocument, presetDocument }
export function designList(language) {
  return designs.map(({ id, copy, industries, palettes, fonts }) => ({
    id, name: copy[language].name, summary: copy[language].summary, industries,
    palettes: palettes.map(palette => palette.id), fonts: fonts.map(pair => pair.heading + ' / ' + pair.body),
  }))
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
    industries: NEWSLETTER_STOCK_INDUSTRIES, slots: NEWSLETTER_STOCK_SLOT_IDS, fonts: newsletterFonts().map(font => font.family) }
}
