import type { NewsletterChallengeProvider } from './newsletter.js'
import {
  NEWSLETTER_SIGNUP_EMAIL_TAG,
  NEWSLETTER_SIGNUP_PUBLIC_PATHS,
  newsletterSignupHoneypotName,
  type NewsletterSignupFieldKind,
  type NewsletterSignupFormPublic,
  type NewsletterSignupFormStyle,
  type NewsletterSignupTag,
} from './newsletter-signup.js'
import { NEWSLETTER_SIGNUP_WORDS, fillNewsletterSignupWords } from './newsletter-signup-words.js'

/**
 * The one renderer of a signup form (docs/plans/2026-10-16-newsletter-signup-forms.md
 * → "The snippet"). The admin's preview, the copied embed code, the hosted
 * page and the brief for a coding assistant all read it, so a form is drawn
 * once and looks the same wherever it stands. The shape mirrors Mailchimp's
 * generated embed — shell, form, field groups, the required indicator, the
 * response boxes, the honeypot, the submit, one script and an inline config
 * — under Nessie's own ids and classes.
 */

/** The two public origins a snippet names: the API's for posting and the script, the admin's for the hosted pages. */
export type NewsletterSignupOrigins = { admin: string; api: string }

/** HTML-escapes a value for an attribute or text; every public form renderer uses it. */
export const escapePublicFormHtml = (value: string): string => value
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;')

const esc = escapePublicFormHtml

export const trimPublicFormOrigin = (origin: string): string => origin.replace(/\/+$/, '')
const trimOrigin = trimPublicFormOrigin

/** The hosted form's address, the one to share from an app or a message. */
export const newsletterSignupPageUrl = (origins: Pick<NewsletterSignupOrigins, 'admin'>, formId: string): string =>
  `${trimOrigin(origins.admin)}${NEWSLETTER_SIGNUP_PUBLIC_PATHS.page(formId)}`

export const newsletterSignupPostUrl = (origins: Pick<NewsletterSignupOrigins, 'api'>, formId: string): string =>
  `${trimOrigin(origins.api)}${NEWSLETTER_SIGNUP_PUBLIC_PATHS.post(formId)}`

export const newsletterSignupPostJsonUrl = (origins: Pick<NewsletterSignupOrigins, 'api'>, formId: string): string =>
  `${trimOrigin(origins.api)}${NEWSLETTER_SIGNUP_PUBLIC_PATHS.postJson(formId)}`

export const newsletterSignupScriptUrl = (origins: Pick<NewsletterSignupOrigins, 'api'>): string =>
  `${trimOrigin(origins.api)}${NEWSLETTER_SIGNUP_PUBLIC_PATHS.script}`

/** What the embed script is told about one form: its fields for validation, and the words it says itself. */
export type NewsletterSignupEmbedConfig = {
  fields: Array<{ kind: NewsletterSignupFieldKind; label: string; required: boolean; tag: NewsletterSignupTag }>
  id: string
  successMessage: string
  words: { email: string; failed: string; required: string }
}

export const newsletterSignupEmbedConfig = (form: NewsletterSignupFormPublic): NewsletterSignupEmbedConfig => {
  const words = NEWSLETTER_SIGNUP_WORDS[form.language]
  return {
    fields: form.fields.map((field) => ({
      kind: field.kind, label: field.label, required: field.required, tag: field.tag,
    })),
    id: form.id,
    successMessage: form.successMessage || words.almostFinished,
    words: { email: words.errors.email, failed: words.errors.failed, required: words.errors.required },
  }
}

export const PUBLIC_FORM_FONT = '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif'

/**
 * The classic look: a card on white, one column, 44 px controls. Every rule
 * is scoped under the shell's id, so a site's own styles stay its own.
 */
const CLASSIC_CSS = [
  `#nessie_embed_signup{box-sizing:border-box;max-width:600px;margin:0;padding:24px;background:#fff;color:#1f2933;`
  + `font:15px/1.45 ${PUBLIC_FORM_FONT};border:1px solid #e3e8ee;border-radius:12px}`,
  '#nessie_embed_signup *{box-sizing:border-box}',
  '#nessie_embed_signup h2{margin:0 0 6px;font-size:20px;line-height:1.3;font-weight:600}',
  '#nessie_embed_signup .nessie-description{margin:0 0 14px;color:#52606d}',
  '#nessie_embed_signup .indicates-required{text-align:right;font-size:12px;color:#7b8794;margin:0 0 8px}',
  '#nessie_embed_signup .asterisk{color:#c05621}',
  '#nessie_embed_signup .nessie-field-group{margin:0 0 14px}',
  '#nessie_embed_signup label{display:block;font-size:14px;font-weight:600;margin:0 0 6px}',
  '#nessie_embed_signup input[type=text],#nessie_embed_signup input[type=email],#nessie_embed_signup input[type=tel],'
  + '#nessie_embed_signup select{width:100%;height:44px;padding:0 12px;border:1px solid #cbd2d9;border-radius:8px;'
  + 'background:#fff;color:inherit;font:inherit}',
  '#nessie_embed_signup input:focus,#nessie_embed_signup select:focus{outline:2px solid #0b172a;outline-offset:1px}',
  '#nessie_embed_signup .nessie-help{display:block;margin:4px 0 0;font-size:12px;color:#7b8794}',
  '#nessie_embed_signup input.nessie_inline_error,#nessie_embed_signup select.nessie_inline_error{border-color:#c53030}',
  '#nessie_embed_signup div.nessie_inline_error{margin:6px 0 0;font-size:13px;color:#c53030}',
  '#nessie_embed_signup .response{display:none;margin:0 0 14px;padding:10px 12px;border-radius:8px;font-size:14px}',
  '#nessie_embed_signup #nessie-error-response{background:#fff5f5;color:#9b2c2c}',
  '#nessie_embed_signup #nessie-success-response{background:#f0fff4;color:#276749}',
  '#nessie_embed_signup .button{display:inline-block;height:44px;padding:0 20px;border:0;border-radius:8px;'
  + 'background:#0b172a;color:#fff;font:inherit;font-weight:600;cursor:pointer}',
  '#nessie_embed_signup .button:disabled{opacity:.6;cursor:default}',
  '#nessie_embed_signup .nessie-challenge{margin:0 0 14px}',
].join('\n')

/** The horizontal look: the fields and the button on one row, for a footer; the words above them keep the width. */
const HORIZONTAL_CSS = [
  '#nessie_embed_signup.nessie-signup--horizontal{max-width:none;padding:20px 24px}',
  '#nessie_embed_signup.nessie-signup--horizontal #nessie_embed_signup_scroll{display:flex;flex-wrap:wrap;'
  + 'align-items:flex-end;gap:12px}',
  '#nessie_embed_signup.nessie-signup--horizontal h2,#nessie_embed_signup.nessie-signup--horizontal .nessie-description,'
  + '#nessie_embed_signup.nessie-signup--horizontal .indicates-required,'
  + '#nessie_embed_signup.nessie-signup--horizontal #nessie-responses{flex:1 0 100%;margin:0}',
  '#nessie_embed_signup.nessie-signup--horizontal .indicates-required{margin:0 0 -4px}',
  '#nessie_embed_signup.nessie-signup--horizontal .nessie-field-group{flex:1 1 220px;margin:0}',
  '#nessie_embed_signup.nessie-signup--horizontal .nessie-actions{flex:0 0 auto}',
  '#nessie_embed_signup.nessie-signup--horizontal .response{margin:0}',
].join('\n')

export const renderNewsletterSignupStyles = (style: NewsletterSignupFormStyle): string =>
  style === 'unstyled' ? '' : style === 'horizontal' ? `${CLASSIC_CSS}\n${HORIZONTAL_CSS}` : CLASSIC_CSS

const INPUT_TYPES: Record<Exclude<NewsletterSignupFieldKind, 'choice'>, string> = {
  email: 'email', phone: 'tel', text: 'text',
}

/**
 * The managed challenges a team may put on a form, under its own keys: the
 * widget each draws above the button, and the script that drives it. The
 * provider adds its own response field to the form, so the script posts it
 * as any other field.
 */
export const NEWSLETTER_CHALLENGE_WIDGETS: Record<
  NewsletterChallengeProvider, { className: string; script: string }
> = {
  hcaptcha: { className: 'h-captcha', script: 'https://js.hcaptcha.com/1/api.js' },
  turnstile: { className: 'cf-turnstile', script: 'https://challenges.cloudflare.com/turnstile/v0/api.js' },
}

export const renderPublicFormChallenge = (challenge: NewsletterSignupFormPublic['challenge']): string[] => (challenge
  ? [`<div class="nessie-challenge ${NEWSLETTER_CHALLENGE_WIDGETS[challenge.provider].className}"`
    + ` data-sitekey="${esc(challenge.siteKey)}"></div>`]
  : [])

const renderField = (field: NewsletterSignupFormPublic['fields'][number]): string => {
  const id = `nessie-${field.tag}`
  const asterisk = field.required ? ' <span class="asterisk">*</span>' : ''
  const required = field.required ? ' required' : ''
  const control = field.kind === 'choice'
    ? `<select name="${esc(field.tag)}" class="${field.required ? 'required ' : ''}select" id="${id}"${required}>`
      + '<option value=""></option>'
      + field.options.map((option) => `<option value="${esc(option.value)}">${esc(option.label)}</option>`).join('')
      + '</select>'
    : `<input type="${INPUT_TYPES[field.kind]}" name="${esc(field.tag)}" class="${field.required ? 'required ' : ''}`
      + `${field.kind}" id="${id}"${required} value=""${field.kind === 'email' ? ' autocomplete="email"' : ''}>`
  const help = field.help ? `<small class="nessie-help">${esc(field.help)}</small>` : ''
  return `<div class="nessie-field-group" data-nessie-field="${esc(field.tag)}">`
    + `<label for="${id}">${esc(field.label)}${asterisk}</label>${control}${help}</div>`
}

/**
 * The form's HTML without the script tags: the shell, its styles and the
 * form. The hosted page draws this and loads the script itself; the embed
 * code is this with the two script tags after the form.
 */
export const renderNewsletterSignupMarkup = (
  form: NewsletterSignupFormPublic,
  origins: Pick<NewsletterSignupOrigins, 'api'>,
): string => {
  const words = NEWSLETTER_SIGNUP_WORDS[form.language]
  const styles = renderNewsletterSignupStyles(form.style)
  const lines = [
    '<div id="nessie_embed_shell">',
    ...(styles ? ['<style>', styles, '</style>'] : []),
    `<div id="nessie_embed_signup" class="nessie-signup nessie-signup--${form.style}" lang="${esc(form.language)}">`,
    `<form action="${esc(newsletterSignupPostUrl(origins, form.id))}" method="post" id="nessie-embedded-subscribe-form"`
    + ` name="nessie-embedded-subscribe-form" class="validate" data-nessie-form="${esc(form.id)}" target="_self" novalidate>`,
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
    `<div aria-hidden="true" style="position:absolute;left:-5000px;"><input type="text" name="${newsletterSignupHoneypotName(form.id)}"`
    + ' tabindex="-1" value="" autocomplete="off"></div>',
    `<div class="clear nessie-actions"><input type="submit" name="subscribe" id="nessie-embedded-subscribe" class="button"`
    + ` value="${esc(form.buttonLabel || words.button)}"></div>`,
    '</div>',
    '</form>',
    '</div>',
    '</div>',
  ]
  return lines.join('\n')
}

/** The scripts a form needs, by address, in order: the managed challenge's when it has one, then Nessie's own. */
export const newsletterSignupScriptUrls = (
  form: Pick<NewsletterSignupFormPublic, 'challenge'>,
  origins: Pick<NewsletterSignupOrigins, 'api'>,
): string[] => [
  ...(form.challenge ? [NEWSLETTER_CHALLENGE_WIDGETS[form.challenge.provider].script] : []),
  newsletterSignupScriptUrl(origins),
]

/** The script tags a snippet ends with: the scripts themselves, and this form's config pushed to Nessie's. */
export const renderNewsletterSignupScripts = (
  form: NewsletterSignupFormPublic,
  origins: Pick<NewsletterSignupOrigins, 'api'>,
): string => {
  // `</` cannot appear inside an inline script; a label that held it would end the script early.
  const config = JSON.stringify(newsletterSignupEmbedConfig(form)).replaceAll('</', '<\\/')
  return newsletterSignupScriptUrls(form, origins).map((url) => `<script src="${esc(url)}" async defer></script>\n`).join('')
    + `<script>(window.nessieSignup=window.nessieSignup||[]).push(${config});</script>`
}

/** What a person copies and pastes into their site: the markup, then the scripts, inside the one shell. */
export const renderNewsletterSignupEmbedCode = (
  form: NewsletterSignupFormPublic,
  origins: Pick<NewsletterSignupOrigins, 'api'>,
): string => {
  const markup = renderNewsletterSignupMarkup(form, origins)
  // The scripts sit inside the shell, after the form, so the snippet is one element to paste.
  const shellEnd = markup.lastIndexOf('\n</div>')
  return `<!-- Begin Nessie signup form -->\n${markup.slice(0, shellEnd)}\n${renderNewsletterSignupScripts(form, origins)}`
    + `${markup.slice(shellEnd)}\n<!-- End Nessie signup form -->`
}

/**
 * A whole page holding only the form, for the admin's preview frame: a
 * neutral background a site might have, and no script, so the preview is a
 * picture of the form and nothing in it runs.
 */
export const renderPublicFormPreviewDocument = (language: string, markup: string): string =>
  `<!doctype html><html lang="${esc(language)}"><head><meta charset="utf-8">`
  + `<meta name="viewport" content="width=device-width, initial-scale=1">`
  + `<style>html,body{margin:0;background:#f5f7fa}body{padding:24px;font:15px/1.45 ${PUBLIC_FORM_FONT};color:#1f2933}`
  // No provider script runs in the preview, so the challenge's place is drawn as a labelled box.
  + `.nessie-challenge:empty{display:flex;align-items:center;justify-content:center;min-height:65px;`
  + `border:1px dashed #9aa5b1;border-radius:6px;color:#52606d;font-size:13px}`
  + `.cf-turnstile:empty::after{content:"Cloudflare Turnstile"}.h-captcha:empty::after{content:"hCaptcha"}</style>`
  + `</head><body>${markup}</body></html>`

export const renderNewsletterSignupPreviewDocument = (
  form: NewsletterSignupFormPublic,
  origins: Pick<NewsletterSignupOrigins, 'api'>,
): string => renderPublicFormPreviewDocument(form.language, renderNewsletterSignupMarkup(form, origins))

const KIND_WORDS: Record<NewsletterSignupFieldKind, string> = {
  choice: 'one of the listed values', email: 'an email address', phone: 'a phone number', text: 'text',
}

/**
 * The brief a person hands a coding assistant: everything it needs to put
 * this form on a site or in an app without reading Nessie's docs — the
 * ready-made snippet, the hosted link, and the endpoint with its fields,
 * answers and rules. Plain Markdown, one copy.
 */
export const renderNewsletterSignupAssistantBrief = (
  form: NewsletterSignupFormPublic,
  origins: NewsletterSignupOrigins,
): string => {
  const words = NEWSLETTER_SIGNUP_WORDS[form.language]
  const postJson = newsletterSignupPostJsonUrl(origins, form.id)
  const honeypot = newsletterSignupHoneypotName(form.id)
  const fieldLines = form.fields.map((field) => {
    const options = field.kind === 'choice' ? `; one of: ${field.options.map((option) => `\`${option.value}\``).join(', ')}` : ''
    return `- \`${field.tag}\` — ${field.label}: ${KIND_WORDS[field.kind]}, ${field.required ? 'required' : 'optional'}`
      + `, at most 500 characters${options}`
  })
  const example = form.fields.map((field) => `${field.tag}=${field.kind === 'email' ? 'jane%40example.com'
    : field.kind === 'choice' ? encodeURIComponent(field.options[0]?.value ?? '') : field.kind === 'phone' ? '%2B420777123456' : 'Jane'}`)
  return [
    `# Add the "${form.title}" signup form from ${form.brandName}`,
    '',
    'You are wiring a newsletter signup into a website or an app. Do exactly this; do not invent fields or endpoints.',
    '',
    '## What happens when somebody signs up',
    '',
    `1. They submit the form. The server answers at once; on success show the message it returns (by default: "${words.almostFinished}").`,
    '2. They get one confirmation email and are subscribed only after pressing the link in it (double opt-in). Nothing else is sent before that.',
    `3. The link lands on a confirmation page. Nothing more is needed from your side.`,
    '',
    '## Option A — paste the ready-made snippet (websites)',
    '',
    'Paste this where the form should appear. It loads a small script that validates the fields, posts without leaving'
    + ' the page and shows the answer inline. Style it with CSS scoped under `#nessie_embed_signup`'
    + (form.style === 'unstyled' ? ' (this version brings no styles of its own).' : ', or pick the Unstyled version in Nessie to use the site\'s own styles.'),
    '',
    '```html',
    renderNewsletterSignupEmbedCode(form, origins),
    '```',
    '',
    '## Option B — link to the hosted form (apps, messages, QR codes)',
    '',
    `Open or share: ${newsletterSignupPageUrl(origins, form.id)}`,
    '',
    'It is a plain web page in the form\'s language that does everything above by itself.',
    '',
    '## Option C — call the endpoint yourself (custom forms, native apps, servers)',
    '',
    `\`POST ${postJson}\``,
    '',
    'Send the fields as `application/x-www-form-urlencoded` or as a JSON object with the same keys:',
    '',
    ...fieldLines,
    `- \`${honeypot}\` — a honeypot; always send it empty. A filled honeypot is treated as a bot and nothing is stored.`,
    '',
    'The answer is always HTTP 200 with this JSON:',
    '',
    '```json',
    `{ "result": "success" | "error", "msg": "<a sentence in ${form.language} to show the person>", "field": "EMAIL" | null }`,
    '```',
    '',
    '`field` names the input at fault when there is one. Show `msg` as it is; do not translate or replace it.'
    + ' CORS allows any origin, so a browser may call it directly; send no cookies or credentials.',
    '',
    'Example with curl:',
    '',
    '```sh',
    `curl -X POST '${postJson}' \\`,
    `  -H 'content-type: application/x-www-form-urlencoded' \\`,
    `  --data '${[...example, `${honeypot}=`].join('&')}'`,
    '```',
    '',
    'Example in browser JavaScript:',
    '',
    '```js',
    `const body = new URLSearchParams({ ${form.fields.map((field) => `${field.tag}: ${field.kind === 'email' ? 'email' : `values.${field.tag}`}`).join(', ')}, ${JSON.stringify(honeypot)}: '' })`,
    `const response = await fetch(${JSON.stringify(postJson)}, { method: 'POST', body, credentials: 'omit', headers: { accept: 'application/json' } })`,
    "const answer = await response.json() // { result, msg, field }",
    "if (answer.result === 'success') showMessage(answer.msg) else showError(answer.msg, answer.field)",
    '```',
    '',
    `JSONP, for an old page: \`GET ${postJson}&c=<callback>&EMAIL=...\` answers \`<callback>({...})\`.`,
    '',
    `Without JavaScript, a plain HTML form may post to \`${newsletterSignupPostUrl(origins, form.id)}\` (method \`post\`, the same field names);`
    + ' the browser is then sent to a page that says to check the inbox.',
    '',
    '## Rules',
    '',
    '- Keep the field names exactly as listed; unknown names are ignored.',
    '- Do not store what people type anywhere else, and do not send the same address twice in a row: a repeat within five'
    + ' minutes is refused, and a repeat later only re-sends the confirmation email.',
    '- Limits: 20 submits a minute from one address, 600 an hour for this form. On `"result": "error"` show `msg` and let the person retry; do not retry automatically.',
    '- An address that is already subscribed is answered as success with a message saying so.',
  ].join('\n')
}

/** The email field of a form, which every form has exactly one of. */
export const newsletterSignupEmailField = <Field extends { tag: string }>(fields: readonly Field[]): Field | null =>
  fields.find((field) => field.tag === NEWSLETTER_SIGNUP_EMAIL_TAG) ?? null

/** The fixed words a form falls back on, with the team and title filled in where they appear. */
export const newsletterSignupPageWords = (form: Pick<NewsletterSignupFormPublic, 'language' | 'brandName' | 'title'>) => {
  const words = NEWSLETTER_SIGNUP_WORDS[form.language]
  const fill = (text: string, email = '') => fillNewsletterSignupWords(text, { email, team: form.brandName, title: form.title })
  return {
    confirmed: (email: string) => ({ lead: fill(words.confirmedPage.lead, email), title: words.confirmedPage.title }),
    invalid: { lead: words.invalidPage.lead, title: words.invalidPage.title },
    notAccepting: words.notAcceptingPage.lead,
    sent: (email: string) => ({ lead: fill(words.sentPage.lead, email), title: words.sentPage.title }),
  }
}
