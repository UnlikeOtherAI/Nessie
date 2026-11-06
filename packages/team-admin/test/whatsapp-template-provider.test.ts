import assert from 'node:assert/strict'
import test from 'node:test'
import { createWhatsAppTemplateProvider } from '../src/whatsapp-template-provider.js'

const accountSid = `AC${'a'.repeat(32)}`
const contentSid = `HX${'b'.repeat(32)}`
const credential = { accountSid, authToken: 'synthetic-only' }
const expected = { name: 'nessie_revision', language: 'cs', category: 'UTILITY' as const, body: 'Dobrý den {{1}}.' }
const content = () => ({ account_sid: accountSid, sid: contentSid, friendly_name: expected.name,
  language: expected.language, types: { 'twilio/text': { body: expected.body } } })
const approval = () => ({ name: expected.name, category: expected.category, content_type: 'twilio/text',
  status: 'received', rejection_reason: '' })

test('creation and approval are separate durable boundaries using the owning US1 account', async () => {
  const calls: Array<{ path: string; method: string; body: unknown }> = []
  const provider = createWhatsAppTemplateProvider({ credential, fetchImpl: async (target, init) => {
    const url = new URL(String(target))
    assert.equal(url.origin, 'https://content.twilio.com')
    assert.equal(new Headers(init?.headers).get('authorization'),
      `Basic ${Buffer.from(`${accountSid}:synthetic-only`).toString('base64')}`)
    calls.push({ path: url.pathname, method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null })
    return Response.json(url.pathname.endsWith('/WhatsApp') ? approval() : content())
  } })
  assert.deepEqual(await provider.create(expected, { '1': 'Zákazník' }), { contentSid })
  assert.equal(calls.length, 1, 'creation must not submit before the caller stores the Content SID')
  assert.deepEqual(calls[0]?.body, { friendly_name: expected.name, language: 'cs',
    variables: { '1': 'Zákazník' }, types: { 'twilio/text': { body: expected.body } } })
  assert.deepEqual(await provider.submit(contentSid, expected), { status: 'received', reason: '' })
  assert.deepEqual(calls.slice(1).map(call => [call.method, call.path]), [
    ['GET', `/v1/Content/${contentSid}`], ['POST', `/v1/Content/${contentSid}/ApprovalRequests/WhatsApp`],
  ])
  assert.deepEqual(calls[2]?.body, { name: expected.name, category: 'UTILITY' })
})

test('lost or contradictory mutations remain uncertain and are never retried by the adapter', async () => {
  for (const mode of ['lost', 'foreign', 'renamed', 'different-words']) {
    let calls = 0
    const provider = createWhatsAppTemplateProvider({ credential, fetchImpl: async () => {
      calls += 1
      if (mode === 'lost') throw new Error('synthetic lost response')
      return Response.json({ ...content(), ...(mode === 'foreign' ? { account_sid: `AC${'c'.repeat(32)}` }
        : mode === 'renamed' ? { friendly_name: 'other_operation' }
          : { types: { 'twilio/text': { body: 'Changed words' } } }) })
    } })
    await assert.rejects(provider.create(expected, { '1': 'Zákazník' }), { uncertain: true })
    assert.equal(calls, 1)
  }
})

test('approval never mutates a foreign account or edited Content resource', async () => {
  for (const changed of [{ account_sid: `AC${'c'.repeat(32)}` }, { language: 'de' },
    { types: { 'twilio/text': { body: 'Different words' } } }]) {
    const provider = createWhatsAppTemplateProvider({ credential, fetchImpl: async (_target, init) => {
      assert.equal(init?.method, 'GET')
      return Response.json({ ...content(), ...changed })
    } })
    await assert.rejects(provider.submit(contentSid, expected), { code: 'WHATSAPP_TEMPLATE_UNAVAILABLE' })
  }
})

test('approval polling retains rejection reasons and paused states without treating them as approved', async () => {
  for (const status of ['received', 'pending', 'approved', 'rejected', 'paused', 'disabled']) {
    const provider = createWhatsAppTemplateProvider({ credential, fetchImpl: async target => Response.json(
      String(target).endsWith('/ApprovalRequests') ? { sid: contentSid, account_sid: accountSid,
        whatsapp: { ...approval(), status, rejection_reason: 'Provider reason' } } : content()) })
    assert.deepEqual(await provider.read(contentSid, expected), { status, reason: 'Provider reason' })
  }
})

test('invalid examples and unsupported authentication content fail before contacting the provider', async () => {
  const provider = createWhatsAppTemplateProvider({ credential, fetchImpl: async () => {
    assert.fail('Invalid content must not reach Twilio')
  } })
  for (const examples of [{}, { '1': 'Example', '2': 'Extra' }]) {
    await assert.rejects(provider.create(expected, examples), { code: 'WHATSAPP_TEMPLATE_VARIABLES_INVALID' })
  }
  await assert.rejects(provider.create({ ...expected, category: 'AUTHENTICATION' }, { '1': '123456' }),
    { code: 'WHATSAPP_TEMPLATE_TYPE_UNSUPPORTED' })
})

test('lost creation discovery scans every page without creating or trusting fuzzy name matches', async () => {
  const calls: string[] = []
  const provider = createWhatsAppTemplateProvider({ credential, fetchImpl: async (target, init) => {
    assert.equal(init?.method, 'GET')
    calls.push(String(target))
    return Response.json(calls.length === 1 ? { contents: [{ ...content(), friendly_name: 'nessie_revision_other' }],
      meta: { next_page_url: 'https://content.twilio.com/v2/Content?PageToken=next' } }
      : { contents: [content()], meta: { next_page_url: null } })
  } })
  assert.deepEqual(await provider.find(expected), { contentSid })
  assert.equal(calls.length, 2)
})

test('discovery refuses ambiguous resources, pagination loops and foreign next-page URLs', async () => {
  for (const mode of ['duplicate', 'loop', 'foreign']) {
    let calls = 0
    const provider = createWhatsAppTemplateProvider({ credential, fetchImpl: async (target, init) => {
      assert.equal(init?.method, 'GET')
      assert.equal(new URL(String(target)).origin, 'https://content.twilio.com')
      calls += 1
      return Response.json({ contents: mode === 'duplicate' ? [content(), content()] : [], meta: {
        next_page_url: mode === 'loop' ? String(target) : mode === 'foreign' ? 'https://example.test/steal' : null,
      } })
    } })
    await assert.rejects(provider.find(expected))
    assert.equal(calls, 1)
  }
})
