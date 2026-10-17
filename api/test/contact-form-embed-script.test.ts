import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { type TestContext } from 'node:test'

import { createChallenge, type Challenge } from 'altcha-lib'
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2'
import { JSDOM } from 'jsdom'
import {
  CONTACT_FORM_WORDS,
  contactFormEmbedConfig,
  contactFormHoneypotName,
  renderContactFormMarkup,
  type ContactFormPublic,
} from '@nessie/schemas'

import { minifyNewsletterEmbed } from '../scripts/copy-static.mjs'

/*
 * The one embed script on a page with a contact form (docs/standards/contact-forms.md
 * → "The embed script"): the markup and the config exactly as the contact
 * form renderer draws and pushes them, the script as the API serves it, and
 * the API as a fetch that is a function. The signup forms' own suite holds
 * the script's signup behaviour.
 */

const SCRIPT = minifyNewsletterEmbed(readFileSync(new URL('../src/newsletter-embed/embed.js', import.meta.url), 'utf8'))
const API = 'https://api.nessie.test'
const FORM = '3b1f4c2a-8d7e-4f6a-9b0c-1d2e3f4a5b6c'
const words = CONTACT_FORM_WORDS['en-GB']

const FORM_PUBLIC: ContactFormPublic = {
  accepting: true,
  buttonLabel: 'Send',
  challenge: null,
  description: '',
  fields: [
    { help: '', kind: 'email', label: 'Email', options: [], required: true, tag: 'EMAIL' },
    { help: '', kind: 'text', label: 'Name', options: [], required: true, tag: 'FNAME' },
    { help: '', kind: 'textarea', label: 'Message', options: [], required: true, tag: 'MESSAGE' },
    { help: '', kind: 'select', label: 'Topic', options: [{ label: 'Coffee', value: 'coffee' }], required: false, tag: 'TOPIC' },
    {
      help: '', kind: 'radio', label: 'Size', options: [{ label: 'Small', value: 's' }, { label: 'Large', value: 'l' }],
      required: true, tag: 'SIZE',
    },
    {
      help: '', kind: 'checkboxes', label: 'Days', options: [{ label: 'Monday', value: 'mon' }, { label: 'Friday', value: 'fri' }],
      required: true, tag: 'DAYS',
    },
    { help: '', kind: 'checkbox', label: 'I am over 18', options: [], required: true, tag: 'ADULT' },
    { help: '', kind: 'consent', label: 'Send me news', options: [], required: false, tag: 'MARKETING' },
  ],
  id: FORM,
  language: 'en-GB',
  style: 'classic',
  successMessage: '',
  teamName: 'Acme Coffee',
  title: 'Get in touch',
}

const issue = (): Promise<Challenge> => createChallenge({
  algorithm: 'PBKDF2/SHA-256', cost: 3, counter: 6, deriveKey, expiresAt: new Date(Date.now() + 600_000),
  hmacKeySignatureSecret: 'k', hmacSignatureSecret: 's',
})

type Post = { body: URLSearchParams; url: string }

const pageWith = (t: TestContext, answer: () => unknown = () => ({ field: null, msg: words.thanks, result: 'success' })) => {
  const challenges: string[] = []
  const posts: Post[] = []
  const fetch = async (url: string, init: { body?: string } = {}) => {
    if (url.endsWith('/challenge')) {
      challenges.push(url)
      const challenge = await issue()
      return { json: async () => challenge, ok: true, status: 200 }
    }
    posts.push({ body: new URLSearchParams(init.body ?? ''), url })
    return { json: async () => answer(), ok: true, status: 200 }
  }
  const dom = new JSDOM(`<!doctype html><html><body>${renderContactFormMarkup(FORM_PUBLIC, { api: API })}</body></html>`, {
    runScripts: 'outside-only', url: 'https://cafe.example/contact',
  })
  const { window } = dom
  t.after(() => window.close())
  Object.defineProperty(window, 'crypto', { configurable: true, value: { subtle: globalThis.crypto.subtle } })
  Object.assign(window, { fetch })
  window.eval(SCRIPT)
  window.eval(`(window.nessieSignup=window.nessieSignup||[]).push(${JSON.stringify(contactFormEmbedConfig(FORM_PUBLIC))});`)
  const form = window.document.querySelector<HTMLFormElement>('form#nessie-embedded-contact-form')!
  const $ = <T extends Element>(selector: string) => {
    const found = form.querySelector<T>(selector)
    assert.ok(found, selector)
    return found
  }
  const submit = () => form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
  /** The words under each element at fault, by its name or, for an option list, its id. */
  const inline = () => Object.fromEntries([...form.querySelectorAll('div.nessie_inline_error')].map((note) => {
    const before = note.previousElementSibling as HTMLElement
    const at = before.tagName === 'LABEL' ? before.querySelector('input')! : before
    return [at.getAttribute('name') ?? at.id, note.textContent]
  }))
  return { $, challenges, form, inline, posts, submit, window }
}

const until = async (condition: () => boolean, what: string) => {
  const deadline = Date.now() + 10_000
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

test('a contact form fetches its own challenge, and every kind is checked before anything is posted', async (t) => {
  const page = pageWith(t)
  await until(() => page.challenges.length === 1, 'the challenge')
  assert.deepEqual(page.challenges, [`${API}/api/contact/forms/${FORM}/challenge`])

  page.$<HTMLInputElement>('[name="EMAIL"]').value = 'not an address'
  page.$<HTMLTextAreaElement>('[name="MESSAGE"]').value = 'x'.repeat(5_001)
  page.submit()
  assert.deepEqual(page.inline(), {
    ADULT: words.errors.required,
    EMAIL: words.errors.email,
    FNAME: words.errors.required,
    MESSAGE: words.errors.tooLong,
    'nessie-DAYS': words.errors.required,
    'nessie-SIZE': words.errors.required,
  })
  assert.equal(page.$('fieldset#nessie-SIZE').getAttribute('aria-invalid'), 'true', 'an option list marks its fieldset')
  assert.equal(page.$('#nessie-EMAIL').getAttribute('aria-invalid'), 'true')
  assert.equal(page.window.document.activeElement?.getAttribute('name'), 'EMAIL', 'the first at fault is focused')
  assert.equal(page.posts.length, 0)
})

test('a filled form posts every kind as a browser does, and says the form’s thanks', async (t) => {
  const page = pageWith(t)
  page.$<HTMLInputElement>('[name="EMAIL"]').value = 'jana@example.com'
  page.$<HTMLInputElement>('[name="FNAME"]').value = 'Jana'
  page.$<HTMLTextAreaElement>('[name="MESSAGE"]').value = 'Do you roast decaf?'
  page.$<HTMLInputElement>('#nessie-SIZE-1').checked = true
  page.$<HTMLInputElement>('#nessie-DAYS-0').checked = true
  page.$<HTMLInputElement>('#nessie-DAYS-1').checked = true
  page.$<HTMLInputElement>('[name="ADULT"]').checked = true
  page.submit()
  assert.deepEqual(page.inline(), {})
  await until(() => page.posts.length === 1, 'the post')
  const [post] = page.posts
  assert.equal(post?.url, `${API}/api/contact/post-json?f=${FORM}`)
  assert.deepEqual(post?.body.getAll('DAYS'), ['mon', 'fri'], 'several tick boxes, one value each')
  assert.equal(post?.body.get('SIZE'), 'l')
  assert.equal(post?.body.get('ADULT'), 'yes')
  assert.equal(post?.body.has('MARKETING'), false, 'an unticked box is left out')
  assert.equal(post?.body.get(contactFormHoneypotName(FORM)), '')
  assert.ok(post?.body.get('altcha'), 'the proof of work rides along')
  await until(() => page.$<HTMLDivElement>('#nessie-success-response').textContent === words.thanks, 'the thanks')
})

test('the server’s answer about an option list marks its fieldset', async (t) => {
  const page = pageWith(t, () => ({ field: 'DAYS', msg: words.errors.required, result: 'error' }))
  page.$<HTMLInputElement>('[name="EMAIL"]').value = 'jana@example.com'
  page.$<HTMLInputElement>('[name="FNAME"]').value = 'Jana'
  page.$<HTMLTextAreaElement>('[name="MESSAGE"]').value = 'Hello'
  page.$<HTMLInputElement>('#nessie-SIZE-0').checked = true
  page.$<HTMLInputElement>('#nessie-DAYS-0').checked = true
  page.$<HTMLInputElement>('[name="ADULT"]').checked = true
  page.submit()
  await until(() => page.posts.length === 1, 'the post')
  await until(() => page.$('fieldset#nessie-DAYS').getAttribute('aria-invalid') === 'true', 'the fieldset marked')
  assert.equal(page.$<HTMLDivElement>('#nessie-error-response').textContent, words.errors.required)
})
