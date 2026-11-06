import assert from 'node:assert/strict'
import test from 'node:test'
import { assertWhatsAppTextWindow } from '../src/whatsapp-message-policy.js'
import { createWhatsAppProvider, type WhatsAppProviderSend } from '../src/whatsapp-provider.js'

const sid = (prefix: string, char = 'a') => prefix + char.repeat(32)
const credential = { accountSid: sid('AC'), authToken: 'synthetic-secret' }
const expected = { name: 'support_reply', language: 'cs', category: 'UTILITY' as const,
  body: 'Dobrý den {{1}}, vaše objednávka {{2}} je připravena.' }
const content = () => ({ sid: sid('HX'), account_sid: credential.accountSid,
  language: expected.language, types: { 'twilio/text': { body: expected.body } } })
const approval = () => ({ sid: sid('HX'), account_sid: credential.accountSid,
  whatsapp: { name: expected.name, category: expected.category, content_type: 'twilio/text', status: 'approved' } })
const input: WhatsAppProviderSend = { from: 'whatsapp:+447700900001', to: 'whatsapp:US.ABC123',
  statusCallback: 'https://api.example.test/status', content: {
    kind: 'template', contentSid: sid('HX'), expected, variables: { '1': 'Zoë', '2': '123' },
  } }

test('free-form sending rejects expired, future and invalid inbound timestamps at the provider boundary', () => {
  const now = new Date('2026-11-06T12:00:00Z')
  assert.doesNotThrow(() => assertWhatsAppTextWindow(new Date(now.getTime() - 86399999), now))
  for (const inbound of [new Date(now.getTime() - 86400000), new Date(now.getTime() + 1), new Date(NaN)]) {
    assert.throws(() => assertWhatsAppTextWindow(inbound, now), { code: 'WHATSAPP_WINDOW_CLOSED' })
  }
})

test('changed, foreign, unapproved or non-text templates cannot reach the Messages API', async () => {
  const cases = [
    { content: { ...content(), account_sid: sid('AC', 'b') } },
    { content: { ...content(), sid: sid('HX', 'b') } },
    { content: { ...content(), language: 'de' } },
    { content: { ...content(), types: { 'twilio/text': { body: 'Changed words' } } } },
    { content: { ...content(), types: { ...content().types, 'twilio/media': { media: ['https://example.test/image'] } } } },
    ...['paused', 'rejected', 'received', 'pending', 'disabled', 'unknown'].map(status => ({
      approval: { ...approval(), whatsapp: { ...approval().whatsapp, status } },
    })),
    { approval: { ...approval(), account_sid: sid('AC', 'b') } },
    { approval: { ...approval(), whatsapp: { ...approval().whatsapp, category: 'MARKETING' } } },
    { approval: { ...approval(), whatsapp: { ...approval().whatsapp, name: 'other_template' } } },
  ]
  for (const changed of cases) {
    const targets: string[] = []
    const provider = createWhatsAppProvider({ parent: credential, fetchImpl: async (target, init) => {
      targets.push(String(target))
      assert.equal(init?.method, 'GET')
      assert.equal(new Headers(init?.headers).get('authorization'),
        `Basic ${Buffer.from(`${credential.accountSid}:${credential.authToken}`).toString('base64')}`)
      return new Response(JSON.stringify(String(target).endsWith('/ApprovalRequests')
        ? changed.approval ?? approval() : changed.content ?? content()))
    } })
    await assert.rejects(provider.sendMessage(credential, input), { code: 'WHATSAPP_TEMPLATE_UNAVAILABLE' })
    assert.equal(targets.length, 2)
    assert.ok(targets.every(target => target.startsWith('https://content.twilio.com/v1/Content/')))
  }
})

test('missing variables never send provider examples, extras never disappear, and expanded length is bounded', async () => {
  const cases: Record<string, string>[] = [{ '1': 'Zoë' }, { '1': 'Zoë', '2': '123', '3': 'extra' },
    { '1': 'a'.repeat(1600), '2': '123' }]
  for (const variables of cases) {
    const provider = createWhatsAppProvider({ parent: credential, fetchImpl: async target => {
      assert.ok(String(target).startsWith('https://content.twilio.com/'))
      return new Response(JSON.stringify(String(target).endsWith('/ApprovalRequests') ? approval() : content()))
    } })
    await assert.rejects(provider.sendMessage(credential, { ...input, content: {
      kind: 'template', contentSid: sid('HX'), expected, variables,
    } }))
  }
})

test('approval outages cannot fall back to free text', async () => {
  const provider = createWhatsAppProvider({ parent: credential, fetchImpl: async target => {
    assert.ok(String(target).startsWith('https://content.twilio.com/'))
    throw new Error('synthetic outage')
  } })
  await assert.rejects(provider.sendMessage(credential, input), { code: 'TRANSPORT_UNAVAILABLE', uncertain: false })
})
