import assert from 'node:assert/strict'
import test from 'node:test'

import { NewsletterSignupFormPublicSchema, renderNewsletterSignupEmbedCode } from '@nessie/schemas'
import { renderToStaticMarkup } from 'react-dom/server'

import { EmbeddedSnippet, NewsletterSignup, splitEmbed } from '../src/home/newsletter-signup'

const ORIGINS = { admin: 'https://app.nessie.works', api: 'https://api.nessie.works' }
const form = NewsletterSignupFormPublicSchema.parse({
  accepting: true,
  buttonLabel: 'Subscribe',
  challenge: null,
  description: 'What shipped and what is next, about once a month.',
  fields: [{ help: '', kind: 'email', label: 'Email address', options: [], required: true, tag: 'EMAIL' }],
  id: '7b4d7c3e-2a1f-4c7b-9f0e-1a2b3c4d5e6f',
  language: 'en-GB',
  style: 'classic',
  successMessage: '',
  brandName: 'Nessie',
  title: 'The Nessie letter',
})
const code = renderNewsletterSignupEmbedCode(form, ORIGINS)

test('the embed code splits into its markup and its two scripts, in order', () => {
  const { html, scripts } = splitEmbed(code)
  assert.ok(!html.includes('<script'))
  assert.ok(html.includes('<form action="https://api.nessie.works/api/newsletter/subscribe/post?f='))
  assert.ok(html.includes('id="nessie_embed_signup"'))
  assert.equal(scripts.length, 2)
  assert.equal(scripts[0]?.src, 'https://api.nessie.works/api/newsletter/embed.js')
  assert.equal(scripts[1]?.src, null)
  assert.match(scripts[1]?.text ?? '', /window\.nessieSignup=window\.nessieSignup\|\|\[\]\)\.push\(/)
})

test('the snippet is drawn as pasted, scripts aside', () => {
  const html = renderToStaticMarkup(<EmbeddedSnippet code={code} label="Newsletter signup" />)
  assert.match(html, /aria-label="Newsletter signup"/)
  assert.ok(html.includes('<h2 class="nessie-title">The Nessie letter</h2>'))
  assert.ok(html.includes('<input type="email" name="EMAIL"'))
  assert.ok(!html.includes('<script'))
})

test('without a pasted snippet the section is not drawn', () => {
  assert.equal(renderToStaticMarkup(<NewsletterSignup code="" />), '')
})

test('the production signup form is reachable on the home page', () => {
  const html = renderToStaticMarkup(<NewsletterSignup />)
  assert.match(html, /data-nessie-form="5c0f5bfa-645e-4018-a1d3-f09eb0c0a990"/)
  assert.match(html, /value="Subscribe to newsletter"/)
})
