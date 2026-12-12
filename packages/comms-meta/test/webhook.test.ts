import assert from 'node:assert/strict'
import { test } from 'node:test'

import { normalizeMetaWebhook } from '../src/webhook.js'

const PAGE = '101'
const IG = '17841400000000001'
const CUSTOMER = '6152483720011'
const T = 1_790_000_000_000

const delivery = (object: string, accountId: string, messaging: unknown[]) => ({
  object, entry: [{ id: accountId, time: T, messaging }],
})
const inbound = (message: Record<string, unknown>, timestamp = T) => ({
  sender: { id: CUSTOMER }, recipient: { id: PAGE }, timestamp, message,
})

test('a Page message: the customer, the text and the instant it was sent', () => {
  // Czech, misspelled ("příjde"), with an emoji.
  assert.deepEqual(normalizeMetaWebhook(delivery('page', PAGE, [
    inbound({ mid: 'm_1', text: 'Dobrý den, kdy mi příjde balík? 📦', unknown_field: { nested: true } }),
  ])), [{
    provider: 'facebook', accountId: PAGE, customerId: CUSTOMER, kind: 'message', messageId: 'm_1',
    text: 'Dobrý den, kdy mi příjde balík? 📦', attachments: [], attachmentUrls: [],
    occurredAt: new Date(T).toISOString(), metadata: null,
  }])
})

test('an Instagram message names the Instagram account', () => {
  const [event] = normalizeMetaWebhook(delivery('instagram', IG, [{
    sender: { id: '9001' }, recipient: { id: IG }, timestamp: T + 1000,
    message: { mid: 'ig_1', text: 'Holaa, teneis la talla M?? gracias 😊' },
  }]))
  assert.equal(event?.provider, 'instagram')
  assert.equal(event?.accountId, IG)
  assert.equal(event?.customerId, '9001')
  assert.equal(event?.occurredAt, new Date(T + 1000).toISOString())
})

test('an echo is the account’s own message, addressed to the customer, with its send key', () => {
  const [event] = normalizeMetaWebhook(delivery('page', PAGE, [{
    sender: { id: PAGE }, recipient: { id: CUSTOMER }, timestamp: T,
    message: { mid: 'm_echo', is_echo: true, app_id: 4242, metadata: 'send-key-1', text: 'Posíláme 🙂' },
  }]))
  assert.equal(event?.kind, 'echo')
  assert.equal(event?.customerId, CUSTOMER)
  assert.equal(event?.metadata, 'send-key-1')
})

test('an echo sent outside Nessie has no send key', () => {
  const [event] = normalizeMetaWebhook(delivery('page', PAGE, [{
    sender: { id: PAGE }, recipient: { id: CUSTOMER }, timestamp: T,
    message: { mid: 'm_suite', is_echo: true, text: 'Sent from Business Suite' },
  }]))
  assert.equal(event?.kind, 'echo')
  assert.equal(event?.metadata, null)
})

test('an unsent message keeps only its id', () => {
  const [event] = normalizeMetaWebhook(delivery('instagram', IG, [{
    sender: { id: '9001' }, recipient: { id: IG }, timestamp: T,
    message: { mid: 'ig_1', is_deleted: true, text: 'omlouvam se, spatna zprava' },
  }]))
  assert.equal(event?.kind, 'unsent')
  assert.equal(event?.messageId, 'ig_1')
  assert.equal(event?.text, '')
  assert.deepEqual(event?.attachments, [])
})

test('attachment-only messages arrive as what they are', () => {
  const events = normalizeMetaWebhook(delivery('page', PAGE, [
    inbound({ mid: 'a_1', attachments: [{ type: 'image', payload: { url: 'https://cdn.example/x.jpg' } }] }),
    inbound({ mid: 'a_2', attachments: [{ type: 'image', payload: { sticker_id: 369239263222822 } }] }),
    inbound({ mid: 'a_3', attachments: [{ type: 'audio' }, { type: 'video' }, { type: 'file' }] }),
    inbound({ mid: 'a_4', attachments: [{ type: 'share' }, { type: 'story_mention' }] }),
    inbound({ mid: 'a_5', attachments: [{ type: 'ig_reel' }, { type: 'reel' }] }),
    inbound({ mid: 'a_6', text: 'Tohle je krásný!!', reply_to: { story: { id: 's_1', url: 'https://x' } } }),
    inbound({ mid: 'a_7', attachments: [{ type: 'fallback' }, { type: 'template' }, 'nonsense'] }),
    inbound({ mid: 'a_8', is_unsupported: true }),
  ]))
  assert.deepEqual(events.map((event) => [event.messageId, event.text, event.attachments]), [
    ['a_1', '', ['image']],
    ['a_2', '', ['sticker']],
    ['a_3', '', ['audio', 'video', 'file']],
    ['a_4', '', ['share', 'story_mention']],
    ['a_5', '', ['reel', 'reel']],
    ['a_6', 'Tohle je krásný!!', ['story_reply']],
    ['a_7', '', ['unsupported', 'unsupported', 'unsupported']],
    ['a_8', '', ['unsupported']],
  ])
})

test('each attachment carries its download link, by position, and only an https one', () => {
  const events = normalizeMetaWebhook(delivery('page', PAGE, [
    inbound({ mid: 'u_1', attachments: [
      { type: 'image', payload: { url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1' } },
      { type: 'share', payload: { url: 'http://plain.example/post' } },
      { type: 'file' },
    ], reply_to: { story: { id: 's_1', url: 'https://story.example' } } }),
    inbound({ mid: 'u_2', is_deleted: true }),
  ]))
  assert.deepEqual(events.map((event) => [event.messageId, event.attachments, event.attachmentUrls]), [
    ['u_1', ['image', 'share', 'file', 'story_reply'],
      ['https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1', null, null, null]],
    ['u_2', [], []],
  ])
})

test('several entries in one delivery are read in order', () => {
  const events = normalizeMetaWebhook({
    object: 'page',
    entry: [
      { id: PAGE, time: T, messaging: [
        inbound({ mid: 'm_1', text: 'první' }),
        inbound({ mid: 'm_2', text: 'druhá' }, T + 1),
      ] },
      { id: '102', time: T, messaging: [{
        sender: { id: '777' }, recipient: { id: '102' }, timestamp: T + 2,
        message: { mid: 'm_3', text: 'Grüß Gott, habt ihr morgen offen?' },
      }] },
    ],
  })
  assert.deepEqual(events.map((event) => [event.accountId, event.messageId]), [
    [PAGE, 'm_1'], [PAGE, 'm_2'], ['102', 'm_3'],
  ])
})

test('events it does not know yield nothing', () => {
  assert.deepEqual(normalizeMetaWebhook(delivery('page', PAGE, [
    { sender: { id: CUSTOMER }, recipient: { id: PAGE }, timestamp: T,
      reaction: { mid: 'm_1', action: 'react', emoji: '❤' } },
    { sender: { id: CUSTOMER }, recipient: { id: PAGE }, timestamp: T, read: { watermark: T } },
    { sender: { id: CUSTOMER }, recipient: { id: PAGE }, timestamp: T, postback: { payload: 'START' } },
  ])), [])
  assert.deepEqual(normalizeMetaWebhook(delivery('whatsapp_business_account', PAGE, [
    inbound({ mid: 'm_1', text: 'hello' }),
  ])), [])
})

test('malformed input yields nothing and never throws', () => {
  const bodies: unknown[] = [
    null, undefined, 'page', 42, [], {}, { object: 'page' }, { object: 'page', entry: 'x' },
    { object: 'page', entry: [null, 1, { id: 5, messaging: [] }, { id: PAGE, messaging: 'x' }] },
    delivery('page', PAGE, [
      inbound({ text: 'no mid' }),
      { recipient: { id: PAGE }, timestamp: T, message: { mid: 'm_1' } },
      inbound({ mid: 'm_2', text: 'far future' }, 1e20),
      inbound({ mid: 'm_3', text: 'no instant' }, Number.NaN),
      { sender: { id: CUSTOMER }, recipient: { id: PAGE }, timestamp: String(T), message: { mid: 'm_4' } },
    ]),
    { object: 'hasOwnProperty', entry: [] },
  ]
  for (const body of bodies) {
    assert.deepEqual(normalizeMetaWebhook(body), [], JSON.stringify(body) ?? String(body))
  }
})
