import { CONTACT_FORM_CHOICE_KINDS, type ContactFormField, type ContactFormValue } from './contact-forms.js'
import { CONTACT_FORM_WORDS, fillContactFormWords } from './contact-form-words.js'
import type { UiLanguage } from './identity.js'
import {
  NEWSLETTER_DEFAULT_STYLE,
  NEWSLETTER_EMAIL_METRICS as M,
  escapeNewsletterHtml as esc,
} from './newsletter-email.js'
import { newsletterFooterColor } from './newsletter-email-render.js'
import { newsletterFontFallback } from './newsletter-fonts.js'
import {
  renderPublicFormConfirmationEmail,
  type NewsletterSignupConfirmationEmail,
} from './newsletter-signup-email.js'

/**
 * The two emails a contact form sends (docs/standards/contact-forms.md): the
 * marketing confirmation, only when the box was ticked — a signup's
 * confirmation in the contact form's own words — and the note that tells the
 * team what somebody wrote, which a reply answers.
 */

/** The marketing confirmation email: one button, its confirm link, nothing that counts or tracks. */
export const renderContactFormMarketingEmail = (input: {
  confirmUrl: string
  email: string
  language: UiLanguage
  postalAddress: string
  teamName: string
}): NewsletterSignupConfirmationEmail => {
  const words = CONTACT_FORM_WORDS[input.language].marketingEmail
  const fill = (text: string) => fillContactFormWords(text, { email: input.email, team: input.teamName })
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

export type ContactFormNotifyInput = {
  /** The address the person gave: the reply goes to it. */
  email: string
  /** The form's fields, in its order: each answer is shown under the field's own label. */
  fields: ReadonlyArray<Pick<ContactFormField, 'kind' | 'label' | 'options' | 'tag'>>
  formTitle: string
  language: UiLanguage
  /** Whether the marketing box was ticked, so a confirmation is on its way to them. */
  marketing: boolean
  /** The name they gave, given and family joined; empty when the form asked none. */
  name: string
  values: Readonly<Record<string, ContactFormValue>>
}

export type ContactFormNotifyEmail = { html: string; subject: string; text: string }

/** A tick box ticked; the same mark in every language. */
const TICKED = '✓'

/** An answer as a person reads it: a choice by its option's label, a tick box as a tick, several joined. */
const answerOf = (field: ContactFormNotifyInput['fields'][number], value: ContactFormValue | undefined): string => {
  if (value === undefined) return ''
  if (field.kind === 'checkbox' || field.kind === 'consent') return value === 'yes' ? TICKED : ''
  const labelOf = (said: string) => CONTACT_FORM_CHOICE_KINDS.includes(field.kind)
    ? field.options.find((option) => option.value === said)?.label ?? said
    : said
  return (Array.isArray(value) ? value : [value]).map(labelOf).join(', ')
}

const STYLE = NEWSLETTER_DEFAULT_STYLE
const STACK = newsletterFontFallback(STYLE.fontFamily)
const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"'

/**
 * The note to the team: who wrote through which form, every answer under its
 * label in the form's order, whether they asked for news, and that a reply
 * goes to them. It is the team's own mail, so it has no footer, no link and
 * nothing that counts.
 */
export const renderContactFormNotifyEmail = (input: ContactFormNotifyInput): ContactFormNotifyEmail => {
  const words = CONTACT_FORM_WORDS[input.language].notifyEmail
  const who = input.name.trim() || input.email
  const fill = (text: string) => fillContactFormWords(text, { email: input.email, name: who, title: input.formTitle })
  const subject = fill(words.subject)
  const lead = fill(words.lead)
  const reply = fill(words.reply)
  const ticked = input.marketing ? fill(words.ticked) : ''
  const answers = input.fields
    .map((field) => ({ answer: answerOf(field, input.values[field.tag]), label: field.label }))
    .filter((row) => row.answer !== '')
  const paragraph = `margin:0 0 ${M.blockGap}px 0;font-size:${M.text.fontSize}px;line-height:${M.text.lineHeight};`
  const rows = answers.map((row) => '<tr>'
    + `<td valign="top" style="padding:0 16px 8px 0;font-weight:700;white-space:nowrap;">${esc(row.label)}</td>`
    + `<td valign="top" style="padding:0 0 8px 0;white-space:pre-wrap;">${esc(row.answer)}</td></tr>`).join('')

  const html = [
    '<!doctype html>',
    `<html lang="${esc(input.language)}"><head><meta charset="utf-8">`,
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${esc(subject)}</title>`,
    '</head>',
    `<body style="margin:0;padding:${M.pagePadding}px 12px;background:${STYLE.backgroundColor};">`,
    `<table ${TABLE} width="100%" style="max-width:${M.width}px;margin:0 auto;background:#ffffff;`
    + `border-radius:${M.cardRadius}px;"><tr><td style="padding:${M.cardPadding}px;font-family:${esc(STACK)};`
    + `color:${STYLE.textColor};font-size:${M.text.fontSize}px;line-height:${M.text.lineHeight};">`,
    `<p style="${paragraph}">${esc(lead)}</p>`,
    rows ? `<table ${TABLE} style="margin:0 0 ${M.blockGap}px 0;">${rows}</table>` : '',
    ticked ? `<p style="${paragraph}">${esc(ticked)}</p>` : '',
    `<p style="margin:0;color:${newsletterFooterColor(STYLE)};">${esc(reply)}</p>`,
    '</td></tr></table>',
    '</body></html>',
  ].filter((line) => line.length > 0).join('\n')

  const text = [
    lead,
    answers.map((row) => `${row.label}:\n${row.answer}`).join('\n\n'),
    ticked,
    '----------',
    reply,
  ].filter((part) => part.length > 0).join('\n\n')

  return { html, subject, text }
}
