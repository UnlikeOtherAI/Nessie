import assert from 'node:assert/strict'
import test from 'node:test'
import { createWhatsAppProvider, type WhatsAppProviderSend } from '../src/whatsapp-provider.js'

const sid = (prefix: string, char = 'a') => prefix + char.repeat(32)
const parent = { accountSid: sid('AC'), authToken: 'synthetic-parent' }
const child = { accountSid: sid('AC', 'b'), authToken: 'synthetic-child' }
const input: WhatsAppProviderSend = {
  from: 'whatsapp:+447700900001', to: 'whatsapp:US.ABC123',
  statusCallback: 'https://api.example.test/whatsapp/status?send=93ddfbfc-50ce-46fd-8bbb-e31478aad5ce',
  content: { kind: 'text', lastInboundAt: new Date(), body: 'Dobrý den, jak vám můžeme pomoci?' },
}
const expected = { name: 'support_reply', language: 'en_GB', category: 'UTILITY' as const, body: 'Hello {{1}}' }
const receipt = () => ({ sid: sid('SM'), account_sid: child.accountSid, from: input.from, to: input.to,
  body: input.content.kind === 'text' ? input.content.body : '', direction: 'outbound-api', status: 'queued',
  num_media: '0', date_created: new Date().toUTCString(), error_code: null })
const json = (value: unknown, status = 201) => new Response(JSON.stringify(value), { status })

test('WhatsApp text and templates use the owning US1 account and exact per-send callback', async () => {
  const sent: URLSearchParams[] = []
  const provider = createWhatsAppProvider({ parent, fetchImpl: async (target, init) => {
    if (String(target).startsWith('https://content.twilio.com/')) {
      assert.equal(init?.method, 'GET')
      return json({ sid: sid('HX'), account_sid: child.accountSid, language: expected.language,
        types: { 'twilio/text': { body: expected.body } },
        whatsapp: { ...expected, content_type: 'twilio/text', status: 'approved' } })
    }
    assert.equal(String(target), `https://api.twilio.com/2010-04-01/Accounts/${child.accountSid}/Messages.json`)
    assert.equal(init?.method, 'POST')
    assert.equal(init?.redirect, 'error')
    assert.equal(new Headers(init?.headers).get('authorization'),
      `Basic ${Buffer.from(`${child.accountSid}:${child.authToken}`).toString('base64')}`)
    const fields = new URLSearchParams(String(init?.body))
    sent.push(fields)
    assert.equal(fields.get('From'), input.from)
    assert.equal(fields.get('To'), input.to)
    assert.equal(fields.get('StatusCallback'), input.statusCallback)
    return json({ ...receipt(), ...(fields.has('ContentSid') ? { body: '' } : {}) })
  } })
  await provider.sendMessage(child, input)
  await provider.sendMessage(child, { ...input, content: {
    kind: 'template', contentSid: sid('HX'), expected, variables: { '1': 'Zoë & Jan' },
  } })
  assert.equal(sent[0]!.get('Body'), receipt().body)
  assert.equal(sent[0]!.has('ContentSid'), false)
  assert.equal(sent[1]!.has('Body'), false)
  assert.equal(sent[1]!.has('MediaUrl'), false)
  assert.equal(sent[1]!.get('ContentSid'), sid('HX'))
  assert.deepEqual(JSON.parse(sent[1]!.get('ContentVariables')!), { '1': 'Zoë & Jan' })
})

test('a lost response or contradictory successful receipt never permits an automatic second send', async () => {
  for (const result of [null, {}, { ...receipt(), account_sid: parent.accountSid },
    { ...receipt(), to: 'whatsapp:+447700900002' }, { ...receipt(), direction: 'inbound' },
    { ...receipt(), body: 'Other message' }]) {
    let calls = 0
    const provider = createWhatsAppProvider({ parent, fetchImpl: async () => {
      calls += 1
      if (result === null) throw new Error('Lost response containing synthetic-secret')
      return json(result)
    } })
    await assert.rejects(provider.sendMessage(child, input), error => {
      assert.equal((error as { uncertain: boolean }).uncertain, true)
      assert.equal(String(error).includes('synthetic-secret'), false)
      return true
    })
    assert.equal(calls, 1)
  }
})

test('a definite provider refusal stays distinct from uncertain delivery', async () => {
  const provider = createWhatsAppProvider({ parent, fetchImpl: async () => json({ code: 63016 }, 400) })
  await assert.rejects(provider.sendMessage(child, input), { code: 'TWILIO_63016', uncertain: false })
})

test('invalid addresses, mixed template fields and unsafe callbacks fail before dispatch', async () => {
  let calls = 0
  const provider = createWhatsAppProvider({ parent, fetchImpl: async () => { calls += 1; return json(receipt()) } })
  for (const value of [{ ...input, from: 'whatsapp:US.ABC123' }, { ...input, to: 'sms:+447700900002' },
    { ...input, statusCallback: 'http://api.example.test/callback' },
    { ...input, statusCallback: 'https://user:password@api.example.test/callback' },
    { ...input, content: { kind: 'template', contentSid: sid('HX'), variables: {}, body: 'Unexpected override' } }]) {
    await assert.rejects(provider.sendMessage(child, value as WhatsAppProviderSend))
  }
  assert.equal(calls, 0)
})
