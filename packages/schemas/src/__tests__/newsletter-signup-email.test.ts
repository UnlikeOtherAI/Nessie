import assert from 'node:assert/strict'
import test from 'node:test'

import { UiLanguageSchema } from '../identity.js'
import {
  renderNewsletterSignupConfirmationEmail,
  type NewsletterSignupConfirmationInput,
} from '../newsletter-signup-email.js'
import { NEWSLETTER_SIGNUP_WORDS, fillNewsletterSignupWords } from '../newsletter-signup-words.js'

const CONFIRM_URL = 'https://api.nessie.test/api/newsletter/subscribe/confirm/AAAA.BBBB'

const input = (overrides: Partial<NewsletterSignupConfirmationInput> = {}): NewsletterSignupConfirmationInput => ({
  confirmUrl: CONFIRM_URL,
  email: 'jana@example.com',
  formTitle: 'Monthly roast notes',
  language: 'en-GB',
  postalAddress: '1 Roast Street\nBrno',
  teamName: 'Acme Coffee',
  ...overrides,
})

const links = (html: string): string[] => [...html.matchAll(/<a\s[^>]*href="([^"]*)"/g)].map((match) => match[1] ?? '')

test('the email says who signed up, with what, for what, and offers one button to the confirmation link', () => {
  const email = renderNewsletterSignupConfirmationEmail(input())
  const words = NEWSLETTER_SIGNUP_WORDS['en-GB'].email
  assert.equal(email.subject, 'Please confirm your subscription to Acme Coffee')
  assert.equal(email.previewText, words.preview)
  assert.ok(email.html.includes(
    'Somebody – we hope you – signed up for news from Acme Coffee with jana@example.com.',
  ))
  assert.ok(email.html.includes(`>${words.button}</a>`), 'the button carries the words')
  assert.deepEqual(links(email.html), [CONFIRM_URL], 'one link, the confirmation, and nothing counted')
  assert.ok(email.html.includes(
    'somebody entered jana@example.com into the form Monthly roast notes',
  ), 'the because line names the address and the form')
  assert.ok(email.html.indexOf('into the form') < email.html.indexOf('1 Roast Street'),
    'the postal address sits under the because line')
  assert.ok(email.html.includes('1 Roast Street<br>Brno'))
  assert.ok(!/<img\b/i.test(email.html), 'no picture, so no open pixel')
  assert.ok(!/unsubscribe/i.test(email.html), 'nobody is on a list yet, so there is nothing to leave')
  assert.ok(email.html.includes('<html lang="en-GB">'))
})

test('the plain text twin carries the same words and the link written out', () => {
  const { text } = renderNewsletterSignupConfirmationEmail(input())
  const words = NEWSLETTER_SIGNUP_WORDS['en-GB'].email
  assert.ok(text.startsWith('Acme Coffee\n\n'))
  assert.ok(text.includes(`${words.button}: ${CONFIRM_URL}`))
  assert.ok(text.includes(words.notYou))
  assert.ok(text.includes(fillNewsletterSignupWords(words.because, {
    email: 'jana@example.com', team: 'Acme Coffee', title: 'Monthly roast notes',
  })))
  assert.ok(text.endsWith('1 Roast Street\nBrno'))
  assert.ok(!/<[a-z]/i.test(text), 'no markup')
})

test('everything a team or a stranger typed is escaped', () => {
  const email = renderNewsletterSignupConfirmationEmail(input({
    confirmUrl: 'https://api.nessie.test/api/newsletter/subscribe/confirm/a"b<c',
    email: '"><script>alert(1)</script>@example.com',
    formTitle: '<b>Bold</b> & "quoted"',
    postalAddress: '<img src=x onerror=alert(1)>',
    teamName: 'Acme & <Sons>',
  }))
  assert.ok(!email.html.includes('<script>'))
  assert.ok(!email.html.includes('<b>Bold</b>'))
  assert.ok(!email.html.includes('<img'))
  assert.ok(!email.html.includes('<Sons>'))
  assert.ok(email.html.includes('Acme &amp; &lt;Sons&gt;'))
  assert.ok(email.html.includes('&lt;b&gt;Bold&lt;/b&gt; &amp; &quot;quoted&quot;'))
  assert.deepEqual(links(email.html), ['https://api.nessie.test/api/newsletter/subscribe/confirm/a&quot;b&lt;c'])
  assert.ok(email.html.includes('<title>Please confirm your subscription to Acme &amp; &lt;Sons&gt;</title>'))
})

test('a team with no postal address or name leaves those lines out', () => {
  const email = renderNewsletterSignupConfirmationEmail(input({ postalAddress: '  ', teamName: '' }))
  assert.ok(!email.html.includes('<br>'))
  assert.ok(!email.text.includes('\n\n\n'))
  assert.ok(email.text.startsWith('Somebody'))
  assert.ok(email.text.endsWith('Nothing more is sent unless you confirm.'))
})

test('every language renders its own words with nothing left unfilled', () => {
  for (const language of UiLanguageSchema.options) {
    const email = renderNewsletterSignupConfirmationEmail(input({ language }))
    const words = NEWSLETTER_SIGNUP_WORDS[language].email
    for (const part of [email.subject, email.previewText, email.html, email.text]) {
      assert.ok(!part.includes('{{'), `${language}: a placeholder is left in ${part.slice(0, 60)}`)
    }
    assert.ok(email.subject.includes('Acme Coffee'), language)
    assert.ok(email.text.includes(`${words.button}: ${CONFIRM_URL}`), language)
    assert.ok(email.html.includes(`<html lang="${language}">`), language)
    assert.ok(email.text.includes('jana@example.com'), language)
    assert.ok(email.text.includes('Monthly roast notes'), language)
  }
})
