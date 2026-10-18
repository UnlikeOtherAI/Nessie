import assert from 'node:assert/strict'
import test from 'node:test'

import { ContactFormPublicSchema, renderContactFormEmbedCode } from '@nessie/schemas'
import { renderToStaticMarkup } from 'react-dom/server'

import { contactUrl, footerColumns } from '../src/home/content'
import { ContactPage } from '../src/pages/contact'
import { pages } from '../src/pages/registry'

const ORIGINS = { admin: 'https://app.nessie.works', api: 'https://api.nessie.works' }
const form = ContactFormPublicSchema.parse({
  accepting: true,
  buttonLabel: 'Send',
  challenge: null,
  description: '',
  fields: [
    { help: '', kind: 'email', label: 'Email address', options: [], required: true, tag: 'EMAIL' },
    { help: '', kind: 'textarea', label: 'Message', options: [], required: true, tag: 'MESSAGE' },
    { help: '', kind: 'consent', label: 'Send me news', options: [], required: false, tag: 'MARKETING' },
  ],
  id: '3c1e2b4a-5d6f-4a7b-8c9d-0e1f2a3b4c5d',
  language: 'en-GB',
  style: 'classic',
  successMessage: '',
  brandName: 'UnlikeOtherAI',
  title: 'Write to Nessie',
})

test('the Contact us page is a page of the site, and every contact link opens it', () => {
  const page = pages.find((entry) => entry.path === '/contact')
  assert.ok(page)
  assert.equal(page.title, 'Contact us')
  assert.equal(contactUrl, '/contact')
  assert.ok(footerColumns.some((column) => column.links.some((link) => link.href === '/contact')))
})

test('before the form is pasted the page offers the address', () => {
  const html = renderToStaticMarkup(<ContactPage code="" />)
  assert.ok(html.includes('href="mailto:hello@nessie.works"'))
  assert.ok(!html.includes('nessie-embedded-contact-form'))
})

test('once pasted the page draws the contact form itself, with no script in the markup', () => {
  const html = renderToStaticMarkup(<ContactPage code={renderContactFormEmbedCode(form, ORIGINS)} />)
  assert.ok(html.includes('id="nessie-embedded-contact-form"'))
  assert.ok(html.includes('<textarea name="MESSAGE"'))
  assert.ok(!html.includes('<script'))
})
