import assert from 'node:assert/strict'
import test from 'node:test'

import { buildOutboundMime } from '@nessie/agent-mail'
import { NEWSLETTER_DEFAULT_STYLE, type NewsletterEmailDocument, type NewsletterSendContext } from '@nessie/schemas'

import {
  buildNewsletterMessage,
  newsletterMessageId,
  newsletterRecipientIdInText,
  type NewsletterMessageInput,
} from '../src/newsletter-message.js'
import { verifyNewsletterRecipientToken } from '../src/newsletter-tokens.js'

const SECRET = 'test-secret-for-newsletter-messages'
const RECIPIENT = '3f2c1a70-9b4e-4d1a-8c55-0e6f7a8b9c0d'

const content: NewsletterEmailDocument = {
  content: [
    { props: { align: 'left', id: 'h', level: 'h1', text: 'October news' }, type: 'Heading' },
    { props: { html: '<p>See <a href="https://acme.test/menu">the menu</a>.</p>', id: 't' }, type: 'Text' },
    { props: { align: 'center', id: 'b', label: 'Order', url: 'https://acme.test/later' }, type: 'Button' },
  ],
  root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
}

const sendContext: NewsletterSendContext = {
  language: 'en-GB',
  // Fixed at send: the button's address was added to the email after, so it is not in the table.
  links: [{ label: 'the menu', url: 'https://acme.test/menu' }],
  logoUrl: null,
  pictures: {},
  postalAddress: '1 Roast Street',
  teamName: 'Acme Coffee',
}

const input = (recipient: NewsletterMessageInput['recipient']): NewsletterMessageInput => ({
  campaign: { content, fromName: 'Acme Coffee', previewText: 'This month', subject: 'October news' },
  origins: { admin: 'https://app.nessie.test', api: 'https://api.nessie.test' },
  recipient,
  secret: SECRET,
  sendContext,
  sender: { address: 'Hello@Acme.Test' },
  to: 'petra@example.com',
})

test("a recipient's copy counts its opens and clicks and carries its own way out", () => {
  const messageId = newsletterMessageId(RECIPIENT, 'Hello@Acme.Test')
  assert.equal(messageId, `nl-${RECIPIENT}@acme.test`)
  const message = buildNewsletterMessage(input({ id: RECIPIENT }), messageId)

  const pixel = message.html?.match(/https:\/\/api\.nessie\.test\/api\/newsletter\/o\/([^"]+)\.gif/)
  assert.ok(pixel)
  assert.equal(verifyNewsletterRecipientToken(pixel[1] ?? '', SECRET), RECIPIENT)

  // The link in the table is counted by its place; the one that is not is sent as written.
  assert.match(message.html ?? '', new RegExp(`/api/newsletter/c/${pixel[1]?.replace('.', '\\.')}/0"`))
  assert.match(message.html ?? '', /href="https:\/\/acme\.test\/later"/)
  assert.match(message.text, /Order: https:\/\/acme\.test\/later/)

  assert.match(message.html ?? '', /https:\/\/app\.nessie\.test\/newsletter\/unsubscribe\/[^"?]+"/)
  assert.match(message.html ?? '', /https:\/\/app\.nessie\.test\/newsletter\/unsubscribe\/[^"?]+\?scope=all"/)
  assert.deepEqual(message.listUnsubscribe, {
    mailto: 'Hello@Acme.Test',
    url: `https://api.nessie.test/api/newsletter/unsubscribe/${pixel[1]}`,
  })

  // And it is a message the mail builder takes.
  const mime = buildOutboundMime({ ...message, fromAddress: 'hello@acme.test' })
  assert.match(mime, /^List-Unsubscribe-Post: List-Unsubscribe=One-Click/m)
  assert.match(mime, /^Subject: October news/m)
})

test('a test counts nothing and its footer leads nowhere', () => {
  const message = buildNewsletterMessage(input(null), 'nl-test-1@acme.test')
  assert.doesNotMatch(message.html ?? '', /\/api\/newsletter\//)
  assert.match(message.html ?? '', /href="https:\/\/acme\.test\/menu"/)
  assert.match(message.html ?? '', /href="#"/)
  assert.equal(message.listUnsubscribe, undefined)
  assert.deepEqual(message.to, ['petra@example.com'])
})

test('a returned message names its recipient by the Message-ID it quotes', () => {
  const bounce = `Final-Recipient: rfc822; petra@example.com\nMessage-ID: <nl-${RECIPIENT.toUpperCase()}@acme.test>\n`
  assert.equal(newsletterRecipientIdInText(bounce), RECIPIENT)
  assert.equal(newsletterRecipientIdInText('Message-ID: <nessie-1234@acme.test>'), null)
  assert.equal(newsletterRecipientIdInText(''), null)
})

test('a stock picture and the Social icons are files of the admin\'s public folder, in a send and in a test', () => {
  const pictured: NewsletterEmailDocument = {
    content: [
      { props: { align: 'center', alt: 'A cup', id: 'p', link: '', pictureId: null, stockId: 'food/item-1', width: 'full' }, type: 'Picture' },
      { props: { align: 'center', id: 's', links: [{ network: 'instagram', url: 'https://instagram.com/acme' }] }, type: 'Social' },
    ],
    root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
  }
  for (const recipient of [{ id: RECIPIENT }, null]) {
    const message = buildNewsletterMessage({ ...input(recipient), campaign: { ...input(recipient).campaign, content: pictured } }, 'nl-x@acme.test')
    assert.match(message.html ?? '', /<img src="https:\/\/app\.nessie\.test\/newsletter-stock\/food\/item-1\.jpg"/)
    assert.match(message.html ?? '', /<img src="https:\/\/app\.nessie\.test\/newsletter-social\/dark\/instagram\.png"/)
  }
})
