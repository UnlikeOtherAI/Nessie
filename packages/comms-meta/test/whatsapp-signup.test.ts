import assert from 'node:assert/strict'
import test from 'node:test'
import { createWhatsAppSignupVerifier } from '../src/whatsapp-signup.js'
import { fakeGraph, graphError, json } from './fake-graph.js'

const config = { appId: '11111111111', appSecret: 'synthetic-app-secret', graphVersion: 'v26.0' }
const input = { code: 'synthetic-one-use-code', wabaId: '22222222222', phoneNumberId: '33333333333',
  phoneNumber: '+447863754949' }
const exchange = () => json({ access_token: 'synthetic-business-token', token_type: 'bearer' })
const listed = () => json({ data: [{ id: input.phoneNumberId, display_phone_number: '+44 7863 754949' }] })
const verified = () => json({ id: input.phoneNumberId, display_phone_number: '447863754949',
  code_verification_status: 'VERIFIED', verified_name: 'Meta business name' })

test('Embedded Signup proves the exact app, WABA membership, international number and OTP verification', async () => {
  const fake = fakeGraph([exchange(), listed(), verified()])
  assert.deepEqual(await createWhatsAppSignupVerifier({ ...config, fetchImpl: fake.fetchImpl }).verify(input),
    { displayName: 'Meta business name' })
  assert.equal(fake.requests.length, 3)
  const [oauth, list, phone] = fake.requests
  assert.equal(oauth!.url.pathname, '/v26.0/oauth/access_token')
  assert.equal(oauth!.url.searchParams.get('client_id'), config.appId)
  assert.equal(oauth!.url.searchParams.get('client_secret'), config.appSecret)
  assert.equal(oauth!.url.searchParams.get('code'), input.code)
  assert.equal(oauth!.url.searchParams.has('redirect_uri'), false)
  assert.equal(list!.url.pathname, `/v26.0/${input.wabaId}/phone_numbers`)
  assert.equal(phone!.url.pathname, `/v26.0/${input.phoneNumberId}`)
  for (const request of fake.requests) {
    assert.equal(request.method, 'GET')
    assert.equal(request.url.origin, 'https://graph.facebook.com')
    assert.deepEqual(request.options, { credentialsPresent: true, maxRedirects: 0 })
  }
  for (const request of [list!, phone!]) {
    assert.equal(request.headers.get('authorization'), 'Bearer synthetic-business-token')
    assert.equal(request.url.searchParams.has('access_token'), false)
  }
})

test('a code exchange refusal never reads customer assets or leaks provider text and credentials', async () => {
  const fake = fakeGraph([graphError(400, 190, undefined, `${input.code} ${config.appSecret}`)])
  await assert.rejects(createWhatsAppSignupVerifier({ ...config, fetchImpl: fake.fetchImpl }).verify(input), error => {
    assert.equal(String(error).includes(input.code), false)
    assert.equal(String(error).includes(config.appSecret), false)
    return true
  })
  assert.equal(fake.requests.length, 1)
})

test('another WABA, a different number, an unverified number and malformed successful proofs are refused', async () => {
  const cases = [
    [exchange(), json({ data: [{ id: '99999999999', display_phone_number: input.phoneNumber }] })],
    [exchange(), json({ data: [{ id: input.phoneNumberId, display_phone_number: '+447972574949' }] })],
    [exchange(), listed(), json({ id: input.phoneNumberId, display_phone_number: input.phoneNumber,
      code_verification_status: 'NOT_VERIFIED' })],
    [exchange(), listed(), json({ id: '99999999999', display_phone_number: input.phoneNumber,
      code_verification_status: 'VERIFIED' })],
    [exchange(), listed(), json({ id: input.phoneNumberId, display_phone_number: '07863754949',
      code_verification_status: 'VERIFIED' })],
    [json({ access_token: 'synthetic-business-token' })],
  ]
  for (const replies of cases) {
    const fake = fakeGraph(replies)
    await assert.rejects(createWhatsAppSignupVerifier({ ...config, fetchImpl: fake.fetchImpl }).verify(input),
      { code: 'PROVIDER_REJECTED' })
  }
})

test('WABA pagination rebuilds the exact path and bearer header instead of following a credential-bearing URL', async () => {
  const fake = fakeGraph([exchange(), json({ data: [], paging: { cursors: { after: 'next-page' },
    next: `https://graph.facebook.com/v26.0/${input.wabaId}/phone_numbers?access_token=never-follow-this` } }),
  listed(), verified()])
  await createWhatsAppSignupVerifier({ ...config, fetchImpl: fake.fetchImpl }).verify(input)
  assert.equal(fake.requests[2]!.url.searchParams.get('after'), 'next-page')
  assert.equal(fake.requests[2]!.url.searchParams.has('access_token'), false)
  for (const next of ['https://attacker.example/next', `https://graph.facebook.com/v26.0/99999999999/phone_numbers`]) {
    const rejected = fakeGraph([exchange(), json({ data: [], paging: { cursors: { after: 'next' }, next } })])
    await assert.rejects(createWhatsAppSignupVerifier({ ...config, fetchImpl: rejected.fetchImpl }).verify(input),
      { code: 'PROVIDER_REJECTED' })
    assert.equal(rejected.requests.length, 2)
  }
})
