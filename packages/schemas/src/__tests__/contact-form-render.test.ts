import assert from 'node:assert/strict'
import test from 'node:test'

import {
  contactFormEmbedConfig,
  contactFormPageUrl,
  renderContactFormAssistantBrief,
  renderContactFormEmbedCode,
  renderContactFormMarkup,
  renderContactFormPreviewDocument,
} from '../contact-form-render.js'
import { CONTACT_FORM_WORDS, fillContactFormWords } from '../contact-form-words.js'
import {
  CONTACT_FORM_PUBLIC_PATHS,
  ContactFormFieldsSchema,
  ContactFormPublicSchema,
  contactFormHoneypotName,
  type ContactFormPublic,
} from '../contact-forms.js'
import { UiLanguageSchema } from '../identity.js'

const ORIGINS = { admin: 'https://app.example.test/', api: 'https://api.example.test' }
const FORM_ID = '3c1e2b4a-5d6f-4a7b-8c9d-0e1f2a3b4c5d'

const form = (over: Partial<ContactFormPublic> = {}): ContactFormPublic => ContactFormPublicSchema.parse({
  accepting: true,
  buttonLabel: '',
  challenge: null,
  description: 'We answer within a day.',
  fields: [
    { help: '', kind: 'email', label: 'Email address', options: [], required: true, tag: 'EMAIL' },
    { help: '', kind: 'text', label: 'First name', options: [], required: false, tag: 'FNAME' },
    { help: '', kind: 'phone', label: 'Phone', options: [], required: false, tag: 'PHONE' },
    {
      help: '', kind: 'select', label: 'Topic', required: true, tag: 'TOPIC',
      options: [{ label: 'Wholesale', value: 'wholesale' }, { label: 'Events & "tastings"', value: 'events' }],
    },
    {
      help: '', kind: 'radio', label: 'Reply by', required: true, tag: 'REPLY',
      options: [{ label: 'Email', value: 'email' }, { label: 'Phone', value: 'phone' }],
    },
    {
      help: '', kind: 'checkboxes', label: 'Interested in', required: false, tag: 'INTEREST',
      options: [{ label: 'Beans', value: 'beans' }, { label: 'Machines', value: 'machines' }],
    },
    { help: '', kind: 'textarea', label: 'Message', options: [], required: true, tag: 'MESSAGE' },
    { help: '', kind: 'checkbox', label: 'I run a café', options: [], required: false, tag: 'CAFE' },
    { help: '', kind: 'consent', label: 'Send me news and offers', options: [], required: false, tag: 'MARKETING' },
  ],
  id: FORM_ID,
  language: 'en-GB',
  style: 'classic',
  successMessage: '',
  brandName: 'Acme Coffee',
  title: 'Write to us',
  ...over,
})

test('every field kind is drawn as the control a person expects, each value escaped', () => {
  const html = renderContactFormMarkup(form(), ORIGINS)
  assert.ok(html.includes('id="nessie-embedded-contact-form"'))
  assert.ok(html.includes('data-nessie-kind="contact"'))
  assert.ok(html.includes(`action="https://api.example.test${CONTACT_FORM_PUBLIC_PATHS.post(FORM_ID)}"`))
  assert.ok(html.includes('<input type="email" name="EMAIL" class="required email" id="nessie-EMAIL" required'))
  assert.ok(html.includes('<input type="tel" name="PHONE" class="phone" id="nessie-PHONE" value="" autocomplete="tel"'))
  assert.ok(html.includes('<select name="TOPIC" class="required select" id="nessie-TOPIC" required>'))
  assert.ok(html.includes('<option value="events">Events &amp; &quot;tastings&quot;</option>'))
  assert.ok(html.includes('<fieldset id="nessie-REPLY"><legend>Reply by <span class="asterisk">*</span></legend>'))
  assert.ok(html.includes('<input type="radio" name="REPLY" id="nessie-REPLY-0" value="email" required>'))
  assert.ok(html.includes('<input type="checkbox" name="INTEREST" id="nessie-INTEREST-1" value="machines">'))
  assert.ok(html.includes('<textarea name="MESSAGE" class="required textarea" id="nessie-MESSAGE" required maxlength="5000"'))
  assert.ok(html.includes('<input type="checkbox" name="CAFE" id="nessie-CAFE" value="yes"><span>I run a café</span>'))
  assert.ok(html.includes('<input type="checkbox" name="MARKETING" id="nessie-MARKETING" value="yes">'))
  assert.ok(html.includes(`name="${contactFormHoneypotName(FORM_ID)}" tabindex="-1"`))
  assert.ok(html.includes(`value="${CONTACT_FORM_WORDS['en-GB'].button}"`), 'a blank button label takes the fixed word')
  assert.ok(!html.includes('<script'))
})

test('the marketing tick box is never pre-ticked and never required', () => {
  const html = renderContactFormMarkup(form(), ORIGINS)
  const box = html.slice(html.indexOf('name="MARKETING"'), html.indexOf('</label>', html.indexOf('name="MARKETING"')))
  assert.ok(!box.includes('checked'))
  assert.ok(!box.includes('required'))
  const fields = form().fields.map((field) => ({ ...field, propertyKey: null }))
  const withEmailProperty = fields.map((field) => (field.tag === 'EMAIL' ? { ...field, propertyKey: 'email' } : field))
  assert.ok(ContactFormFieldsSchema.safeParse(withEmailProperty).success)
  const requiredConsent = withEmailProperty.map((field) => (field.kind === 'consent' ? { ...field, required: true } : field))
  assert.equal(ContactFormFieldsSchema.safeParse(requiredConsent).success, false)
})

test('the embed code holds the markup, the one embed script and a contact config inside the shell', () => {
  const code = renderContactFormEmbedCode(form(), ORIGINS)
  assert.ok(code.startsWith('<!-- Begin Nessie contact form -->\n<div id="nessie_embed_shell">'))
  assert.ok(code.endsWith('</div>\n<!-- End Nessie contact form -->'))
  assert.ok(code.includes('<script src="https://api.example.test/api/newsletter/embed.js" async defer></script>'))
  const config = /\.push\((\{.*\})\);<\/script>/.exec(code)
  assert.ok(config?.[1])
  const parsed = JSON.parse(config[1]) as ReturnType<typeof contactFormEmbedConfig>
  assert.equal(parsed.kind, 'contact')
  assert.deepEqual(parsed.fields.find((field) => field.tag === 'INTEREST')?.options, ['beans', 'machines'])
  assert.equal(parsed.successMessage, CONTACT_FORM_WORDS['en-GB'].thanks)
  assert.equal(parsed.limits.message, 5000)
})

test('a managed challenge is drawn above the button and its script loads first', () => {
  const code = renderContactFormEmbedCode(form({ challenge: { provider: 'turnstile', siteKey: 'site-key' } }), ORIGINS)
  assert.ok(code.includes('<div class="nessie-challenge cf-turnstile" data-sitekey="site-key"></div>'))
  assert.ok(code.indexOf('challenges.cloudflare.com') < code.indexOf('/api/newsletter/embed.js'))
})

test('the preview is the markup in a page, with no script', () => {
  const document = renderContactFormPreviewDocument(form(), ORIGINS)
  assert.ok(document.startsWith('<!doctype html><html lang="en-GB">'))
  assert.ok(document.includes('id="nessie-embedded-contact-form"'))
  assert.ok(!document.includes('<script'))
})

test('the brief names every field, the honeypot, the hosted link and the rule about the marketing box', () => {
  const brief = renderContactFormAssistantBrief(form(), ORIGINS)
  assert.ok(brief.startsWith('# Add the "Write to us" contact form from Acme Coffee'))
  assert.equal(contactFormPageUrl(ORIGINS, FORM_ID), `https://app.example.test/contact/${FORM_ID}`)
  assert.ok(brief.includes(contactFormPageUrl(ORIGINS, FORM_ID)))
  assert.ok(brief.includes('- `INTEREST` — Interested in: any of the listed values; send the field once per ticked value'))
  assert.ok(brief.includes('- `MARKETING` — Send me news and offers: the marketing tick box'))
  assert.ok(brief.includes(`- \`${contactFormHoneypotName(FORM_ID)}\` — a honeypot; always send it empty.`))
  assert.ok(brief.includes('Never tick the marketing box for the person.'))
})

test('every language renders a complete form', () => {
  for (const language of UiLanguageSchema.options) {
    const html = renderContactFormMarkup(form({ language }), ORIGINS)
    assert.ok(!html.includes('{{'), language)
    assert.ok(html.includes(CONTACT_FORM_WORDS[language].indicatesRequired), language)
  }
})

test('hosted contact receipts need only the email address and invalid links need no interpolation', () => {
  for (const language of UiLanguageSchema.options) {
    const words = CONTACT_FORM_WORDS[language]
    assert.ok(!words.invalidPage.lead.includes('{{'), language)
    for (const page of [words.sentPage, words.marketingConfirmedPage]) {
      const lead = fillContactFormWords(page.lead, { email: 'visitor@example.org' })
      assert.ok(lead.includes('visitor@example.org') && !lead.includes('{{'), language)
    }
  }
})
