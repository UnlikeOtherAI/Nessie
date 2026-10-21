import type { UiLanguage } from './identity.js'
import {
  NEWSLETTER_DEFAULT_STYLE,
  NEWSLETTER_EMAIL_METRICS as M,
  escapeNewsletterHtml as esc,
} from './newsletter-email.js'
import { newsletterButtonTextColor, newsletterFooterColor } from './newsletter-email-render.js'
import { newsletterFontFallback } from './newsletter-fonts.js'
import { NEWSLETTER_SIGNUP_WORDS, fillNewsletterSignupWords } from './newsletter-signup-words.js'

/**
 * The one email a signup sends: "press this to confirm". It is drawn the way
 * a campaign is — tables and inline styles, because that is what mail apps
 * agree on — in the newsletter's own default colours, with the system font a
 * mail app has without loading anything. It carries one link, the
 * confirmation's, and nothing that counts or tracks: no open pixel, no
 * counted links, no unsubscribe, because nobody is on a list yet
 * (docs/standards/newsletter-signup-forms.md). A contact form's marketing
 * confirmation is the same email in its own words
 * (`renderPublicFormConfirmationEmail`).
 */

export type NewsletterSignupConfirmationInput = {
  /** The address the person typed; the email goes to it and names it. */
  email: string
  /** The signup's confirmation link on the API's public origin. */
  confirmUrl: string
  /** The form's title, which the "because" line names. */
  formTitle: string
  language: UiLanguage
  /** The team's postal address, as a newsletter's footer carries it; empty when it has none. */
  postalAddress: string
  teamName: string
}

export type NewsletterSignupConfirmationEmail = {
  html: string
  /** The one line a mail app shows after the subject. */
  previewText: string
  subject: string
  text: string
}

/** A confirmation email's words, already filled in for the person and the team. */
export type PublicFormConfirmationWords = {
  because: string
  button: string
  lead: string
  notYou: string
  preview: string
  subject: string
}

const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"'
const STYLE = NEWSLETTER_DEFAULT_STYLE
const STACK = newsletterFontFallback(STYLE.fontFamily)

const addressLines = (postalAddress: string): string[] =>
  postalAddress.trim() ? postalAddress.trim().split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : []

/**
 * A public form's confirmation email: the team's name, the lead, one button,
 * the "not you" line, then the "because" line with the team's postal address
 * under it, with a plain-text twin.
 */
export const renderPublicFormConfirmationEmail = (input: {
  confirmUrl: string
  language: UiLanguage
  postalAddress: string
  teamName: string
  words: PublicFormConfirmationWords
}): NewsletterSignupConfirmationEmail => {
  const { because, button, lead, notYou, subject } = input.words
  const previewText = input.words.preview
  const address = addressLines(input.postalAddress)
  const footerColor = newsletterFooterColor(STYLE)
  const buttonText = newsletterButtonTextColor(STYLE.accentColor)
  const paragraph = `margin:0 0 ${M.blockGap}px 0;font-size:${M.text.fontSize}px;line-height:${M.text.lineHeight};`

  const html = [
    '<!doctype html>',
    `<html lang="${esc(input.language)}"><head><meta charset="utf-8">`,
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="x-apple-disable-message-reformatting">',
    `<title>${esc(subject)}</title>`,
    '<style>body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}'
    + 'table{border-collapse:collapse;}'
    + `@media (max-width:${M.width + 20}px){.nl-card{padding:${M.cardPaddingPhone}px !important;}}</style>`,
    '</head>',
    `<body style="margin:0;padding:0;background:${STYLE.backgroundColor};">`,
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${esc(previewText)}`
    + `${'&#847;&zwnj;&nbsp;'.repeat(60)}</div>`,
    `<table ${TABLE} width="100%" bgcolor="${STYLE.backgroundColor}" style="background:${STYLE.backgroundColor};">`,
    `<tr><td align="center" style="padding:${M.pagePadding}px 12px;">`,
    `<table ${TABLE} width="${M.width}" style="width:100%;max-width:${M.width}px;">`,
    `<tr><td class="nl-card" bgcolor="#ffffff" style="background:#ffffff;border-radius:${M.cardRadius}px;`
    + `padding:${M.cardPadding}px;font-family:${esc(STACK)};color:${STYLE.textColor};">`,
    input.teamName.trim()
      ? `<p style="${paragraph}font-size:${M.heading.h2.fontSize}px;line-height:${M.heading.h2.lineHeight};`
        + `font-weight:700;">${esc(input.teamName.trim())}</p>`
      : '',
    `<p style="${paragraph}">${esc(lead)}</p>`,
    `<table ${TABLE} style="margin:0 0 ${M.blockGap}px 0;"><tr><td bgcolor="${STYLE.accentColor}" `
    + `style="background:${STYLE.accentColor};border-radius:${M.button.radius}px;">`
    + `<a href="${esc(input.confirmUrl)}" target="_blank" style="display:inline-block;`
    + `padding:${M.button.paddingY}px ${M.button.paddingX}px;font-family:${esc(STACK)};`
    + `font-size:${M.button.fontSize}px;font-weight:700;line-height:1.2;color:${buttonText};text-decoration:none;">`
    + `${esc(button)}</a></td></tr></table>`,
    `<p style="margin:0;font-size:${M.footer.fontSize + 2}px;line-height:${M.text.lineHeight};">${esc(notYou)}</p>`,
    '</td></tr>',
    `<tr><td align="center" style="padding:${M.pagePadding}px 16px 0 16px;font-family:${esc(STACK)};`
    + `font-size:${M.footer.fontSize}px;line-height:${M.footer.lineHeight};color:${footerColor};">`
    + `<div>${esc(because)}</div>`
    + (address.length > 0 ? `<div>${address.map((line) => esc(line)).join('<br>')}</div>` : '')
    + '</td></tr>',
    '</table></td></tr></table>',
    '</body></html>',
  ].filter((line) => line.length > 0).join('\n')

  const text = [
    input.teamName.trim(),
    lead,
    `${button}: ${input.confirmUrl}`,
    notYou,
    '----------',
    because,
    address.join('\n'),
  ].filter((part) => part.length > 0).join('\n\n')

  return { html, previewText, subject, text }
}

export const renderNewsletterSignupConfirmationEmail = (
  input: NewsletterSignupConfirmationInput,
): NewsletterSignupConfirmationEmail => {
  const words = NEWSLETTER_SIGNUP_WORDS[input.language].email
  const fill = (text: string) =>
    fillNewsletterSignupWords(text, { email: input.email, team: input.teamName, title: input.formTitle })
  return renderPublicFormConfirmationEmail({
    confirmUrl: input.confirmUrl,
    language: input.language,
    postalAddress: input.postalAddress,
    teamName: input.teamName,
    words: {
      because: fill(words.because),
      button: fill(words.button),
      lead: fill(words.lead),
      notYou: fill(words.notYou),
      preview: fill(words.preview),
      subject: fill(words.subject),
    },
  })
}
