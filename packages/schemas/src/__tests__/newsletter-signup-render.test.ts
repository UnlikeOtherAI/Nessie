import assert from 'node:assert/strict'
import test from 'node:test'

import { UiLanguageSchema } from '../identity.js'
import {
  NEWSLETTER_SIGNUP_PUBLIC_PATHS,
  NewsletterSignupFormPublicSchema,
  newsletterSignupHoneypotName,
  type NewsletterSignupFormPublic,
} from '../newsletter-signup.js'
import {
  newsletterSignupEmbedConfig,
  newsletterSignupPageUrl,
  newsletterSignupPageWords,
  renderNewsletterSignupAssistantBrief,
  renderNewsletterSignupEmbedCode,
  renderNewsletterSignupMarkup,
  renderNewsletterSignupPreviewDocument,
  renderNewsletterSignupStyles,
} from '../newsletter-signup-render.js'
import { NEWSLETTER_SIGNUP_WORDS } from '../newsletter-signup-words.js'

const ORIGINS = { admin: 'https://app.example.test/', api: 'https://api.example.test' }
const FORM_ID = '7b4d7c3e-2a1f-4c7b-9f0e-1a2b3c4d5e6f'

test('signup receipts name the address without using the form title as a business name', () => {
  for (const language of UiLanguageSchema.options) {
    const source = { language, title: 'Get the Acme Coffee letter', brandName: 'Get the Acme Coffee letter' }
    const receipt = newsletterSignupPageWords(source)
    for (const page of [receipt.sent('visitor@example.org'), receipt.confirmed('visitor@example.org')]) {
      assert.ok(page.lead.includes('visitor@example.org'), language)
      assert.ok(!page.lead.includes(source.title) && !page.lead.includes('{{'), language)
    }
    assert.ok(receipt.sent('').lead.length > 0 && !receipt.sent('').lead.includes('{{'), language)
  }
})

const form = (over: Partial<NewsletterSignupFormPublic> = {}): NewsletterSignupFormPublic =>
  NewsletterSignupFormPublicSchema.parse({
    accepting: true,
    buttonLabel: 'Count me in',
    challenge: null,
    description: 'One email a month, <no spam>.',
    fields: [
      { help: '', kind: 'email', label: 'Email address', options: [], required: true, tag: 'EMAIL' },
      { help: 'So we can say hello', kind: 'text', label: 'First name', options: [], required: false, tag: 'FNAME' },
      { help: '', kind: 'phone', label: 'Phone', options: [], required: false, tag: 'PHONE' },
      {
        help: '', kind: 'choice', label: 'Interested in', required: true, tag: 'TOPIC',
        options: [{ label: 'Beans & "brews"', value: 'beans' }, { label: 'Events', value: 'events' }],
      },
    ],
    id: FORM_ID,
    language: 'en-GB',
    style: 'classic',
    successMessage: '',
    brandName: 'Acme Coffee',
    title: 'Subscribe to our news',
    ...over,
  })

test('the markup is Mailchimp-shaped under Nessie names, with every value escaped', () => {
  const html = renderNewsletterSignupMarkup(form(), ORIGINS)
  assert.ok(html.startsWith('<div id="nessie_embed_shell">'))
  assert.ok(html.includes('<div id="nessie_embed_signup" class="nessie-signup nessie-signup--classic" lang="en-GB">'))
  assert.ok(html.includes(`action="https://api.example.test${NEWSLETTER_SIGNUP_PUBLIC_PATHS.post(FORM_ID)}"`))
  assert.ok(html.includes(`data-nessie-form="${FORM_ID}"`))
  assert.ok(html.includes('<div id="nessie_embed_signup_scroll">'))
  assert.ok(html.includes('<h2 class="nessie-title">Subscribe to our news</h2>'))
  assert.ok(html.includes('One email a month, &lt;no spam&gt;.'))
  assert.ok(html.includes('<div class="indicates-required"><span class="asterisk">*</span> indicates required</div>'))
  assert.ok(html.includes('<input type="email" name="EMAIL" class="required email" id="nessie-EMAIL" required value="" autocomplete="email">'))
  assert.ok(html.includes('<input type="text" name="FNAME" class="text" id="nessie-FNAME" value="">'))
  assert.ok(html.includes('<small class="nessie-help">So we can say hello</small>'))
  assert.ok(html.includes('<input type="tel" name="PHONE" class="phone" id="nessie-PHONE" value="">'))
  assert.ok(html.includes('<select name="TOPIC" class="required select" id="nessie-TOPIC" required>'))
  assert.ok(html.includes('<option value="beans">Beans &amp; &quot;brews&quot;</option>'))
  assert.ok(html.includes('<div class="response" id="nessie-error-response" style="display:none" role="alert"></div>'))
  assert.ok(html.includes('<div class="response" id="nessie-success-response" style="display:none" role="status"></div>'))
  assert.ok(html.includes(`<input type="text" name="${newsletterSignupHoneypotName(FORM_ID)}" tabindex="-1" value="" autocomplete="off">`))
  assert.ok(html.includes('<input type="submit" name="subscribe" id="nessie-embedded-subscribe" class="button" value="Count me in">'))
  assert.ok(!html.includes('<script'), 'the markup alone carries no script')
})

test('the styles follow the style, and unstyled brings none', () => {
  assert.ok(renderNewsletterSignupStyles('classic').includes('#nessie_embed_signup{'))
  assert.ok(!renderNewsletterSignupStyles('classic').includes('nessie-signup--horizontal'))
  assert.ok(renderNewsletterSignupStyles('horizontal').includes('nessie-signup--horizontal'))
  assert.equal(renderNewsletterSignupStyles('unstyled'), '')
  assert.ok(!renderNewsletterSignupMarkup(form({ style: 'unstyled' }), ORIGINS).includes('<style>'))
  assert.ok(renderNewsletterSignupMarkup(form({ style: 'horizontal' }), ORIGINS).includes('nessie-signup--horizontal'))
})

test('the embed code is the markup with the script and the config inside the shell', () => {
  const code = renderNewsletterSignupEmbedCode(form(), ORIGINS)
  assert.ok(code.startsWith('<!-- Begin Nessie signup form -->\n<div id="nessie_embed_shell">'))
  assert.ok(code.endsWith('</div>\n<!-- End Nessie signup form -->'))
  assert.ok(code.includes('<script src="https://api.example.test/api/newsletter/embed.js" async defer></script>'))
  const config = /\.push\((\{.*\})\);<\/script>/.exec(code)
  assert.ok(config?.[1])
  const parsed = JSON.parse(config[1].replaceAll('<\\/', '</')) as ReturnType<typeof newsletterSignupEmbedConfig>
  assert.equal(parsed.id, FORM_ID)
  assert.deepEqual(parsed.fields.map((field) => field.tag), ['EMAIL', 'FNAME', 'PHONE', 'TOPIC'])
  assert.equal(parsed.successMessage, NEWSLETTER_SIGNUP_WORDS['en-GB'].almostFinished)
  assert.equal(parsed.words.required, NEWSLETTER_SIGNUP_WORDS['en-GB'].errors.required)
  // The scripts come after the form and before the shell closes: one element to paste.
  assert.ok(code.indexOf('</form>') < code.indexOf('<script src='))
  assert.ok(code.indexOf('.push(') < code.lastIndexOf('</div>'))
})

test('a label that could end the script early is escaped inside the config', () => {
  const code = renderNewsletterSignupEmbedCode(form({
    fields: [{ help: '', kind: 'email', label: 'Email</script><b>', options: [], required: true, tag: 'EMAIL' }],
  }), ORIGINS)
  const inline = code.slice(code.indexOf('.push('))
  assert.ok(!inline.includes('</script><b>'))
  assert.ok(inline.includes('<\\/script><b>'))
})

test('the form\'s own words win over the fixed ones; the fixed ones fill in where the form says nothing', () => {
  const own = newsletterSignupEmbedConfig(form({ successMessage: 'Thanks! Watch your inbox.' }))
  assert.equal(own.successMessage, 'Thanks! Watch your inbox.')
  const html = renderNewsletterSignupMarkup(form({ buttonLabel: '', language: 'cs' }), ORIGINS)
  assert.ok(html.includes(`value="${NEWSLETTER_SIGNUP_WORDS.cs.button}"`))
  assert.ok(html.includes(NEWSLETTER_SIGNUP_WORDS.cs.indicatesRequired))
  assert.ok(html.includes('lang="cs"'))
})

test('the preview document holds the markup and no script', () => {
  const document = renderNewsletterSignupPreviewDocument(form(), ORIGINS)
  assert.ok(document.startsWith('<!doctype html><html lang="en-GB">'))
  assert.ok(document.includes('<div id="nessie_embed_shell">'))
  assert.ok(!document.includes('<script'))
})

test('the brief names the snippet, the hosted link, the endpoint, every field and the honeypot', () => {
  const brief = renderNewsletterSignupAssistantBrief(form(), ORIGINS)
  assert.ok(brief.startsWith('# Add the "Subscribe to our news" signup form from Acme Coffee'))
  assert.ok(brief.includes(newsletterSignupPageUrl(ORIGINS, FORM_ID)))
  assert.equal(newsletterSignupPageUrl(ORIGINS, FORM_ID), `https://app.example.test/newsletter/subscribe/${FORM_ID}`)
  assert.ok(brief.includes(`POST https://api.example.test${NEWSLETTER_SIGNUP_PUBLIC_PATHS.postJson(FORM_ID)}`))
  assert.ok(brief.includes('- `EMAIL` — Email address: an email address, required'))
  assert.ok(brief.includes('- `TOPIC` — Interested in: one of the listed values, required, at most 500 characters; one of: `beans`, `events`'))
  assert.ok(brief.includes(`- \`${newsletterSignupHoneypotName(FORM_ID)}\` — a honeypot; always send it empty.`))
  assert.ok(brief.includes('<!-- Begin Nessie signup form -->'))
  assert.ok(brief.includes('"result": "success" | "error"'))
  assert.ok(brief.includes('&c=<callback>'))
})

test('a managed challenge draws the provider widget above the button and loads its script first', () => {
  const html = renderNewsletterSignupMarkup(form({ challenge: { provider: 'turnstile', siteKey: '1x00000000000000000000AA' } }), ORIGINS)
  assert.ok(html.includes('<div class="nessie-challenge cf-turnstile" data-sitekey="1x00000000000000000000AA"></div>'))
  assert.ok(html.indexOf('cf-turnstile') < html.indexOf('nessie-actions'))
  const code = renderNewsletterSignupEmbedCode(form({ challenge: { provider: 'hcaptcha', siteKey: 'key' } }), ORIGINS)
  assert.ok(code.includes('<div class="nessie-challenge h-captcha" data-sitekey="key"></div>'))
  assert.ok(code.indexOf('https://js.hcaptcha.com/1/api.js') < code.indexOf('/api/newsletter/embed.js'))
  assert.ok(!renderNewsletterSignupMarkup(form(), ORIGINS).includes('class="nessie-challenge'))
  const preview = renderNewsletterSignupPreviewDocument(form({ challenge: { provider: 'turnstile', siteKey: 'key' } }), ORIGINS)
  assert.ok(preview.includes('.cf-turnstile:empty::after{content:"Cloudflare Turnstile"}'))
  assert.ok(!preview.includes('<script'))
})

test('every language renders a complete form with no placeholder left', () => {
  for (const language of UiLanguageSchema.options) {
    const html = renderNewsletterSignupMarkup(form({ buttonLabel: '', language, title: 'x' }), ORIGINS)
    assert.ok(!html.includes('{{'), language)
    assert.ok(html.includes(NEWSLETTER_SIGNUP_WORDS[language].indicatesRequired), language)
  }
})
