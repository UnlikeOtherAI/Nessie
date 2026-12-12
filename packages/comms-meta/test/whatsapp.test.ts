import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeWhatsAppWebhook } from '../src/whatsapp-webhook.js'
import { registerWhatsAppPhone, sendWhatsAppText, verifyWhatsAppPhone, whatsAppMediaUrl } from '../src/client-whatsapp.js'
import type { MetaCallContext } from '../src/client.js'

const envelope = (value: Record<string, unknown>) => ({
  object: 'whatsapp_business_account', entry: [{ id: '11001', changes: [{ field: 'messages',
    value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '222' }, ...value } }] }],
})
const config: MetaCallContext['config'] = { appId: 'app', appSecret: 'unused', graphVersion: 'v26.0',
  humanAgentTag: false, loginConfigId: null, webhookVerifyToken: 'unused' }

test('incoming texts, documents and terminal statuses retain the WABA, phone and recipient', () => {
  const payload = envelope({ contacts: [{ wa_id: 'wrong' }], messages: [
    { from: '333', id: 'first', timestamp: '100', type: 'text', text: { body: 'Hello' } },
    { from: '333', id: 'second', timestamp: '103', type: 'document', document: { id: '555', caption: 'Quote' } },
  ], statuses: [{ recipient_id: '333', id: 'third', status: 'failed', timestamp: '105', biz_opaque_callback_data: 'send-key' }] })
  const result = normalizeWhatsAppWebhook(payload)
  assert.equal(result.length, 3)
  for (const row of result) assert.deepEqual([row.businessId, row.phoneId, row.customerId], ['11001', '222', '333'])
  assert.deepEqual(result.map(r => r.kind === 'message' ? [r.text, r.media] : [r.status, r.sendKey]),
    [['Hello', null], ['Quote', { id: '555', kind: 'file' }], ['failed', 'send-key']])
  assert.equal(result[0]?.occurredAt, new Date(100_000).toISOString())
  assert.deepEqual(normalizeWhatsAppWebhook({ ...payload, object: 'page' }), [])
  assert.deepEqual(normalizeWhatsAppWebhook(envelope({ ...payload.entry[0]!.changes[0]!.value, metadata: {} })), [])
})

test('number verification follows only cursors on the granted business account and requires provider verification', async () => {
  const visited: string[] = []
  const ctx: MetaCallContext = { config, fetchImpl: async url => {
    visited.push(String(url))
    const second = visited.length > 1
    return Response.json(second ? { data: [{ id: '222', display_phone_number: '+1 555 000 1234', code_verification_status: 'VERIFIED', status: 'CONNECTED', platform_type: 'CLOUD_API' }] }
      : { data: [{ id: '222', display_phone_number: '+1234567890', code_verification_status: 'NOT_VERIFIED' }],
        paging: { cursors: { after: 'next' }, next: 'https://untrusted.invalid/' } })
  } }
  assert.deepEqual(await verifyWhatsAppPhone(ctx, { businessId: '11001', phoneId: '222', token: 'fixture' }),
    { id: '222', address: '+15550001234', needsRegistration: false })
  assert.equal(visited.length, 2)
  assert.ok(visited.every(url => new URL(url).hostname === 'graph.facebook.com' && new URL(url).pathname.endsWith('/11001/phone_numbers')))
})

test('verified status distinguishes existing Cloud and coexistence numbers from numbers still needing registration', async () => {
  const check = (status: string, platform_type: string, is_on_biz_app: boolean) =>
    verifyWhatsAppPhone({ config, fetchImpl: async () => Response.json({ data: [{ id: '222', display_phone_number: '+15550001234',
      code_verification_status: 'VERIFIED', status, platform_type, is_on_biz_app }] }) },
      { token: 'fixture', phoneId: '222', businessId: '11001' })
  assert.equal((await check('CONNECTED','CLOUD_API',false)).needsRegistration, false)
  assert.equal((await check('PENDING','CLOUD_API',true)).needsRegistration, false)
  assert.equal((await check('PENDING','NOT_APPLICABLE',false)).needsRegistration, true)
  await assert.rejects(check('DISCONNECTED','CLOUD_API',false))
  await assert.rejects(check('PENDING','ON_PREMISE',false))
})

test('registration submits exactly six digits in the body and returns only classified errors', async () => {
  let calls = 0
  const pin = String(100000 + Math.floor(Math.random() * 900000))
  const ctx: MetaCallContext = { config, fetchImpl: async (url, init) => {
    calls++
    assert.equal(new URL(String(url)).search, '')
    assert.deepEqual(JSON.parse(String(init?.body)), { messaging_product: 'whatsapp', pin })
    return Response.json({ error: { code: 133005, message: 'provider echo ' + pin } }, { status: 400 })
  } }
  await assert.rejects(registerWhatsAppPhone(ctx, '222', 'fixture', 'short'))
  assert.equal(calls, 0)
  await assert.rejects(registerWhatsAppPhone(ctx, '222', 'fixture', pin), (err: Error) =>
    'graphCode' in err && err.graphCode === 133005 && !err.message.includes(pin))
  assert.equal(calls, 1)
})

test('media lookup must match the media and phone and can only return a provider download URL', async () => {
  const url = 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=555'
  const input = { phoneId: '222', mediaId: '555', token: 'fixture' }
  const get = (value: string, id: string) => whatsAppMediaUrl({ config, fetchImpl: async path => {
    assert.equal(new URL(String(path)).searchParams.get('phone_number_id'), input.phoneId)
    return Response.json({ url: value, id, mime_type: 'image/png' })
  } }, input)
  assert.deepEqual(await get(url, input.mediaId), { url, contentType: 'image/png' })
  await assert.rejects(get(url, '111'))
  await assert.rejects(get('https://example.test/files/file.png', input.mediaId))
})

test('a text send carries its reconciliation key and a missing receipt is uncertain', async () => {
  let receipt = true
  const input = { body: 'Hello', customerId: '333', phoneId: '222', token: 'fixture', sendKey: 'receipt-key' }
  const ctx: MetaCallContext = { config, fetchImpl: async (url, init) => {
    assert.ok(String(url).endsWith('/222/messages'))
    const body = JSON.parse(String(init?.body))
    assert.deepEqual([body.to, body.text.body, body.biz_opaque_callback_data], ['333', 'Hello', 'receipt-key'])
    return Response.json(receipt ? { messages: [{ id: 'wamid.1' }] } : {})
  } }
  await assert.rejects(sendWhatsAppText(ctx, { ...input, body: 'x'.repeat(4097) }), { code: 'PROVIDER_REJECTED' })
  assert.equal(await sendWhatsAppText(ctx, input), 'wamid.1')
  receipt = false
  await assert.rejects(sendWhatsAppText(ctx, input), { code: 'DELIVERY_UNKNOWN' })
})
