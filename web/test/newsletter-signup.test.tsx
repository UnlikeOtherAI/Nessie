import assert from 'node:assert/strict'
import test from 'node:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { EmbeddedSnippet, NewsletterSignup } from '../src/home/newsletter-signup'
import { englishCopy } from './support/catalogs'
import { code } from './support/newsletter'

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
  assert.ok(html.includes(`<h2 class="nessie-title">${englishCopy('newsletter').title}</h2>`))
  assert.ok(html.includes('lang="en-GB"'))
})
