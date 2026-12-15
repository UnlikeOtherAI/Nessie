import {
  CONTACT_FORM_LIMITS,
  CONTACT_FORM_PUBLIC_PATHS,
  contactFormHoneypotName,
  type ContactFormFieldKind,
  type ContactFormPublic,
} from './contact-forms.js'
import { CONTACT_FORM_WORDS } from './contact-form-words.js'
import { NEWSLETTER_SIGNUP_PUBLIC_PATHS } from './newsletter-signup.js'
import {
  escapePublicFormHtml as esc,
  renderNewsletterSignupStyles,
  renderPublicFormChallenge,
  renderPublicFormPreviewDocument,
  trimPublicFormOrigin as trimOrigin,
  NEWSLETTER_CHALLENGE_WIDGETS,
  type NewsletterSignupOrigins,
} from './newsletter-signup-render.js'

/**
 * The one renderer of a contact form, as `newsletter-signup-render.ts` is of a
 * signup form: the preview, the copied embed code, the hosted page and the
 * brief all read it. It draws the same shell, ids and response boxes, so the
 * one embed script and the one stylesheet serve both kinds; the form element
 * is `nessie-embedded-contact-form` and its config says `kind: 'contact'`.
 */

export const contactFormPageUrl = (origins: Pick<NewsletterSignupOrigins, 'admin'>, formId: string): string =>
  `${trimOrigin(origins.admin)}${CONTACT_FORM_PUBLIC_PATHS.page(formId)}`

export const contactFormPostUrl = (origins: Pick<NewsletterSignupOrigins, 'api'>, formId: string): string =>
  `${trimOrigin(origins.api)}${CONTACT_FORM_PUBLIC_PATHS.post(formId)}`

export const contactFormPostJsonUrl = (origins: Pick<NewsletterSignupOrigins, 'api'>, formId: string): string =>
  `${trimOrigin(origins.api)}${CONTACT_FORM_PUBLIC_PATHS.postJson(formId)}`

/** What the embed script is told about one contact form: its kind, its fields and the words it says itself. */
export type ContactFormEmbedConfig = {
  fields: Array<{ kind: ContactFormFieldKind; label: string; options: string[]; required: boolean; tag: string }>
  id: string
  kind: 'contact'
  limits: { message: number; value: number }
  successMessage: string
  words: { email: string; failed: string; required: string; tooLong: string }
}

export const contactFormEmbedConfig = (form: ContactFormPublic): ContactFormEmbedConfig => {
  const words = CONTACT_FORM_WORDS[form.language]
  return {
    fields: form.fields.map((field) => ({
      kind: field.kind, label: field.label, options: field.options.map((option) => option.value),
      required: field.required, tag: field.tag,
    })),
    id: form.id,
    kind: 'contact',
    limits: { message: CONTACT_FORM_LIMITS.messageCharacters, value: CONTACT_FORM_LIMITS.fieldValueCharacters },
    successMessage: form.successMessage || words.thanks,
    words: {
      email: words.errors.email, failed: words.errors.failed, required: words.errors.required,
      tooLong: words.errors.tooLong,
    },
  }
}

/** What a contact form adds to the shared look: the message box, and option lists that sit one per line. */
const CONTACT_CSS = [
  '#nessie_embed_signup textarea{width:100%;min-height:120px;padding:10px 12px;border:1px solid #cbd2d9;'
  + 'border-radius:8px;background:#fff;color:inherit;font:inherit;resize:vertical}',
  '#nessie_embed_signup textarea:focus{outline:2px solid #0b172a;outline-offset:1px}',
  '#nessie_embed_signup textarea.nessie_inline_error{border-color:#c53030}',
  '#nessie_embed_signup fieldset{margin:0;padding:0;border:0}',
  '#nessie_embed_signup legend{padding:0;font-size:14px;font-weight:600;margin:0 0 6px}',
  '#nessie_embed_signup .nessie-option{display:flex;align-items:flex-start;gap:8px;margin:0 0 6px;'
  + 'font-size:14px;font-weight:400}',
  '#nessie_embed_signup .nessie-option input{width:18px;height:18px;margin:2px 0 0;flex:0 0 auto}',
].join('\n')

export const renderContactFormStyles = (style: ContactFormPublic['style']): string => {
  const shared = renderNewsletterSignupStyles(style)
  return shared ? `${shared}\n${CONTACT_CSS}` : ''
}

const INPUT_TYPES: Partial<Record<ContactFormFieldKind, string>> = { email: 'email', phone: 'tel', text: 'text' }

type PublicField = ContactFormPublic['fields'][number]

const optionList = (field: PublicField, type: 'checkbox' | 'radio', id: string): string =>
  field.options.map((option, index) => `<label class="nessie-option" for="${id}-${index}">`
    + `<input type="${type}" name="${esc(field.tag)}" id="${id}-${index}" value="${esc(option.value)}"`
    + `${type === 'radio' && field.required ? ' required' : ''}>`
    + `<span>${esc(option.label)}</span></label>`).join('')

const renderField = (field: PublicField): string => {
  const id = `nessie-${field.tag}`
  const asterisk = field.required ? ' <span class="asterisk">*</span>' : ''
  const required = field.required ? ' required' : ''
  const help = field.help ? `<small class="nessie-help">${esc(field.help)}</small>` : ''
  const group = (inner: string) =>
    `<div class="nessie-field-group" data-nessie-field="${esc(field.tag)}">${inner}${help}</div>`
  // The tick boxes carry their sentence beside the box; option lists are a fieldset with a legend.
  if (field.kind === 'checkbox' || field.kind === 'consent') {
    return group(`<label class="nessie-option" for="${id}"><input type="checkbox" name="${esc(field.tag)}" id="${id}"`
      + ` value="yes"${required}><span>${esc(field.label)}${asterisk}</span></label>`)
  }
  if (field.kind === 'radio' || field.kind === 'checkboxes') {
    return group(`<fieldset id="${id}"><legend>${esc(field.label)}${asterisk}</legend>`
      + `${optionList(field, field.kind === 'radio' ? 'radio' : 'checkbox', id)}</fieldset>`)
  }
  const label = `<label for="${id}">${esc(field.label)}${asterisk}</label>`
  const classes = `${field.required ? 'required ' : ''}${field.kind}`
  if (field.kind === 'textarea') {
    return group(`${label}<textarea name="${esc(field.tag)}" class="${classes}" id="${id}"${required}`
      + ` maxlength="${CONTACT_FORM_LIMITS.messageCharacters}" rows="5"></textarea>`)
  }
  if (field.kind === 'select') {
    return group(`${label}<select name="${esc(field.tag)}" class="${classes}" id="${id}"${required}>`
      + '<option value=""></option>'
      + field.options.map((option) => `<option value="${esc(option.value)}">${esc(option.label)}</option>`).join('')
      + '</select>')
  }
  const autocomplete = field.kind === 'email' ? ' autocomplete="email"' : field.kind === 'phone' ? ' autocomplete="tel"' : ''
  return group(`${label}<input type="${INPUT_TYPES[field.kind] ?? 'text'}" name="${esc(field.tag)}" class="${classes}"`
    + ` id="${id}"${required} value=""${autocomplete} maxlength="${CONTACT_FORM_LIMITS.fieldValueCharacters}">`)
}

/** The form's HTML without the script tags; the embed code is this with the scripts inside the shell. */
export const renderContactFormMarkup = (form: ContactFormPublic, origins: Pick<NewsletterSignupOrigins, 'api'>): string => {
  const words = CONTACT_FORM_WORDS[form.language]
  const styles = renderContactFormStyles(form.style)
  return [
    '<div id="nessie_embed_shell">',
    ...(styles ? ['<style>', styles, '</style>'] : []),
    `<div id="nessie_embed_signup" class="nessie-signup nessie-contact nessie-signup--${form.style}"`
    + ` lang="${esc(form.language)}">`,
    `<form action="${esc(contactFormPostUrl(origins, form.id))}" method="post" id="nessie-embedded-contact-form"`
    + ` name="nessie-embedded-contact-form" class="validate" data-nessie-form="${esc(form.id)}" data-nessie-kind="contact"`
    + ' target="_self" novalidate>',
    '<div id="nessie_embed_signup_scroll">',
    `<h2 class="nessie-title">${esc(form.title)}</h2>`,
    ...(form.description ? [`<p class="nessie-description">${esc(form.description)}</p>`] : []),
    `<div class="indicates-required"><span class="asterisk">*</span> ${esc(words.indicatesRequired)}</div>`,
    ...form.fields.map(renderField),
    ...renderPublicFormChallenge(form.challenge),
    '<div id="nessie-responses" class="clear">',
    '<div class="response" id="nessie-error-response" style="display:none" role="alert"></div>',
    '<div class="response" id="nessie-success-response" style="display:none" role="status"></div>',
    '</div>',
    `<div aria-hidden="true" style="position:absolute;left:-5000px;"><input type="text" name="${contactFormHoneypotName(form.id)}"`
    + ' tabindex="-1" value="" autocomplete="off"></div>',
    `<div class="clear nessie-actions"><input type="submit" name="send" id="nessie-embedded-send" class="button"`
    + ` value="${esc(form.buttonLabel || words.button)}"></div>`,
    '</div>',
    '</form>',
    '</div>',
    '</div>',
  ].join('\n')
}

/** The scripts a contact form needs, in order: the managed challenge's when it has one, then Nessie's embed script. */
export const contactFormScriptUrls = (
  form: Pick<ContactFormPublic, 'challenge'>,
  origins: Pick<NewsletterSignupOrigins, 'api'>,
): string[] => [
  ...(form.challenge ? [NEWSLETTER_CHALLENGE_WIDGETS[form.challenge.provider].script] : []),
  `${trimOrigin(origins.api)}${NEWSLETTER_SIGNUP_PUBLIC_PATHS.script}`,
]

export const renderContactFormScripts = (form: ContactFormPublic, origins: Pick<NewsletterSignupOrigins, 'api'>): string => {
  // `</` cannot appear inside an inline script; a label that held it would end the script early.
  const config = JSON.stringify(contactFormEmbedConfig(form)).replaceAll('</', '<\\/')
  return contactFormScriptUrls(form, origins).map((url) => `<script src="${esc(url)}" async defer></script>\n`).join('')
    + `<script>(window.nessieSignup=window.nessieSignup||[]).push(${config});</script>`
}

export const renderContactFormEmbedCode = (form: ContactFormPublic, origins: Pick<NewsletterSignupOrigins, 'api'>): string => {
  const markup = renderContactFormMarkup(form, origins)
  const shellEnd = markup.lastIndexOf('\n</div>')
  return `<!-- Begin Nessie contact form -->\n${markup.slice(0, shellEnd)}\n${renderContactFormScripts(form, origins)}`
    + `${markup.slice(shellEnd)}\n<!-- End Nessie contact form -->`
}

export const renderContactFormPreviewDocument = (form: ContactFormPublic, origins: Pick<NewsletterSignupOrigins, 'api'>): string =>
  renderPublicFormPreviewDocument(form.language, renderContactFormMarkup(form, origins))

const KIND_WORDS: Record<ContactFormFieldKind, string> = {
  checkbox: 'a tick box; send `yes` when ticked, nothing otherwise',
  checkboxes: 'any of the listed values; send the field once per ticked value',
  consent: 'the marketing tick box; send `yes` only when the person ticked it themselves',
  email: 'an email address',
  phone: 'a phone number',
  radio: 'one of the listed values',
  select: 'one of the listed values',
  text: 'text',
  textarea: `text, at most ${CONTACT_FORM_LIMITS.messageCharacters} characters`,
}

/**
 * The brief a person hands a coding assistant: the snippet, the hosted link
 * and the endpoint, with every field, the honeypot and what the answer says.
 */
export const renderContactFormAssistantBrief = (form: ContactFormPublic, origins: NewsletterSignupOrigins): string => {
  const honeypot = contactFormHoneypotName(form.id)
  const fields = form.fields.map((field) => {
    const options = field.options.length > 0 ? `; one of: ${field.options.map((option) => `\`${option.value}\``).join(', ')}` : ''
    return `- \`${field.tag}\` — ${field.label}: ${KIND_WORDS[field.kind]}${field.required ? ', required' : ''}${options}`
  })
  return [
    `# Add the "${form.title}" contact form from ${form.brandName}`,
    '',
    'Pick one of the three ways below. Each sends the same submission to the same team.',
    '',
    '## Option A: paste the snippet',
    '',
    'Paste this where the form should appear. It brings its own styles and script.',
    '',
    '```html',
    renderContactFormEmbedCode(form, origins),
    '```',
    '',
    '## Option B: link to the hosted form',
    '',
    contactFormPageUrl(origins, form.id),
    '',
    '## Option C: post to the endpoint yourself',
    '',
    `POST ${contactFormPostJsonUrl(origins, form.id)}`,
    '',
    'Send `application/x-www-form-urlencoded` or JSON with these fields:',
    '',
    ...fields,
    `- \`${honeypot}\` — a honeypot; always send it empty.`,
    '',
    'The answer is JSON:',
    '',
    '```json',
    '{ "result": "success" | "error", "msg": "words to show the person", "field": "TAG or null" }',
    '```',
    '',
    'Rules:',
    '',
    '- Never tick the marketing box for the person. Only they may tick it.',
    '- Show `msg` to the person as it is; it is already in the form\'s language.',
    form.challenge
      ? `- The form asks for ${form.challenge.provider === 'turnstile' ? 'Cloudflare Turnstile' : 'hCaptcha'}; `
        + 'post its response field with the rest, or use Option A or B.'
      : '- The endpoint asks for a proof of work the snippet solves; a hand-built form should use Option A or B.',
  ].join('\n')
}
