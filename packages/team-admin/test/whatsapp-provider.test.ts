import assert from 'node:assert/strict'
import test from 'node:test'
import { createWhatsAppProvider, assertWhatsAppSenderBinding } from '../src/whatsapp-provider.js'
import { twilioProviderRequest } from '../src/twilio-provider-request.js'

const sid = (prefix: string, char = 'a') => prefix + char.repeat(32)
const parent = { accountSid: sid('AC'), authToken: 'synthetic-parent' }
const child = { accountSid: sid('AC', 'b'), authToken: 'synthetic-child' }
const operation = '4d1eeb94-7a63-4f61-a0f1-6c9be6b4cfdd'
const binding = { phoneNumber: '+447700900001', wabaId: '12345678901234', displayName: 'Example business',
  inboundUrl: 'https://api.example.com/whatsapp/inbound', statusUrl: 'https://api.example.com/whatsapp/status' }
const sender = () => ({ sid: sid('XE'), status: 'ONLINE' as const, sender_id: `whatsapp:${binding.phoneNumber}`,
  configuration: { waba_id: binding.wabaId }, webhook: {
    callback_url: binding.inboundUrl, callback_method: 'POST', status_callback_url: binding.statusUrl,
    status_callback_method: 'POST',
  } })
const account = () => ({ sid: child.accountSid, owner_account_sid: parent.accountSid,
  auth_token: child.authToken, friendly_name: `Nessie WhatsApp ${operation}`, status: 'active' })
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })

test('customer account create and interrupted-create recovery use the exact parent and durable operation name', async () => {
  const calls: string[] = []
  const provider = createWhatsAppProvider({ parent, fetchImpl: async (target, init) => {
    const url = new URL(String(target))
    calls.push(init?.method ?? 'GET')
    assert.equal(url.origin, 'https://api.twilio.com')
    assert.equal(new Headers(init?.headers).get('authorization'),
      `Basic ${Buffer.from(`${parent.accountSid}:${parent.authToken}`).toString('base64')}`)
    if (init?.method === 'POST') {
      assert.equal(new URLSearchParams(String(init.body)).get('FriendlyName'), `Nessie WhatsApp ${operation}`)
      return json(account(), 201)
    }
    assert.equal(url.searchParams.get('FriendlyName'), `Nessie WhatsApp ${operation}`)
    return json({ accounts: [account()], next_page_uri: null })
  } })
  assert.equal((await provider.createAccount(operation)).sid, child.accountSid)
  assert.equal((await provider.findAccount(operation))?.sid, child.accountSid)
  assert.deepEqual(calls, ['POST', 'GET'])
})

test('account recovery refuses foreign, ambiguous, suspended and incomplete provider evidence', async () => {
  for (const body of [
    { accounts: [{ ...account(), owner_account_sid: sid('AC', 'c') }], next_page_uri: null },
    { accounts: [account(), account()], next_page_uri: null },
    { accounts: [{ ...account(), status: 'suspended' }], next_page_uri: null },
    { accounts: [], next_page_uri: '/another-page' },
  ]) {
    const provider = createWhatsAppProvider({ parent, fetchImpl: async () => json(body) })
    await assert.rejects(provider.findAccount(operation))
  }
})

test('WhatsApp sender create uses subaccount JSON on US1 and configures both exact callbacks', async () => {
  const provider = createWhatsAppProvider({ parent, fetchImpl: async (target, init) => {
    assert.equal(String(target), 'https://messaging.twilio.com/v2/Channels/Senders')
    const headers = new Headers(init?.headers)
    assert.equal(headers.get('authorization'), `Basic ${Buffer.from(`${child.accountSid}:${child.authToken}`).toString('base64')}`)
    assert.equal(headers.get('content-type'), 'application/json')
    assert.equal(init?.redirect, 'error')
    assert.deepEqual(JSON.parse(String(init?.body)), {
      sender_id: `whatsapp:${binding.phoneNumber}`, configuration: { waba_id: binding.wabaId },
      profile: { name: binding.displayName }, webhook: sender().webhook,
    })
    return json(sender(), 201)
  } })
  assert.equal((await provider.createSender(child, binding)).sid, sid('XE'))
})

test('a mismatched or unreadable successful sender create remains uncertain', async () => {
  for (const value of [{ ...sender(), sender_id: 'whatsapp:+447700900002' },
    { ...sender(), configuration: { waba_id: '9999999999' } }, { sid: sid('XE') }]) {
    const provider = createWhatsAppProvider({ parent, fetchImpl: async () => json(value, 201) })
    await assert.rejects(provider.createSender(child, binding), { uncertain: true })
  }
})

test('sender recovery traverses every provider page and refuses cross-origin pagination', async () => {
  const urls: string[] = []
  const provider = createWhatsAppProvider({ parent, fetchImpl: async target => {
    urls.push(String(target))
    return json(urls.length === 1 ? { senders: [], meta: {
      next_page_url: 'https://messaging.twilio.com/v2/Channels/Senders?Channel=whatsapp&PageToken=next',
    } } : { senders: [sender()], meta: { next_page_url: null } })
  } })
  assert.equal((await provider.findSender(child, binding))?.sid, sid('XE'))
  assert.equal(urls.length, 2)
  let calls = 0
  const hostile = createWhatsAppProvider({ parent, fetchImpl: async () => {
    calls += 1
    return json({ senders: [], meta: { next_page_url: 'https://example.com/steal' } })
  } })
  await assert.rejects(hostile.findSender(child, binding), { code: 'INVALID_PAGINATION' })
  assert.equal(calls, 1)
})

test('online status alone never establishes number, WABA or callback ownership', () => {
  assert.doesNotThrow(() => assertWhatsAppSenderBinding(sender(), binding, true))
  assert.throws(() => assertWhatsAppSenderBinding({ ...sender(), webhook: null }, binding, true),
    { code: 'CALLBACK_BINDING_MISMATCH' })
  assert.throws(() => assertWhatsAppSenderBinding(sender(), { ...binding, phoneNumber: '+447700900002' }),
    { code: 'SENDER_BINDING_MISMATCH' })
})

test('transport errors never log credentials, retry or follow redirects', async () => {
  let calls = 0
  const provider = createWhatsAppProvider({ parent, fetchImpl: async () => {
    calls += 1
    throw new Error(`network failure ${parent.authToken}`)
  } })
  await assert.rejects(provider.createAccount(operation), error => {
    assert.equal((error as { uncertain: boolean }).uncertain, true)
    assert.equal(String(error).includes(parent.authToken), false)
    return true
  })
  assert.equal(calls, 1)
})

test('shared provider transport rejects arbitrary origins and paths before exposing a credential', async () => {
  for (const [origin, path] of [['https://twilio.com.attacker.test', '/'],
    ['https://api.twilio.com', '//example.com/'], ['https://api.twilio.com', '/bad\\path']]) {
    await assert.rejects(twilioProviderRequest({ origin, path, username: 'secret', password: 'secret',
      fetchImpl: async () => { throw new Error('Must not fetch') } }), { code: 'REGION_ROUTE_INVALID' })
  }
})
