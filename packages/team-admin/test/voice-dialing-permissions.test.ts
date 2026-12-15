import assert from 'node:assert/strict'
import test from 'node:test'

import { domesticVoiceDialingReady, ensureDomesticVoiceDialing } from
  '../src/voice-dialing-permissions.js'
import { smsProviderRequest, type SmsProviderContext } from '../src/sms-provider-request.js'

const context = (options: { enabled?: boolean; lostPost?: boolean; apply?: boolean } = {}) => {
  let enabled = options.enabled ?? false
  const requests: Array<{ url: string; method: string; update?: unknown }> = []
  const provider: SmsProviderContext = { config: { accountSid: `AC${'a'.repeat(32)}`,
    apiKeySid: `SK${'b'.repeat(32)}`, apiKeySecret: 'secret', webhookAuthToken: 'secret' },
  fetchImpl: async (url, init) => {
    const method = init?.method ?? 'GET'
    const fields = init?.body instanceof URLSearchParams ? init.body : null
    const update = fields?.get('UpdateRequest')
    requests.push({ url: String(url), method, ...(update ? { update: JSON.parse(update) as unknown } : {}) })
    if (method === 'POST') {
      if (options.apply !== false) enabled = true
      if (options.lostPost) throw new Error('Response lost')
      return new Response(JSON.stringify({ update_count: 1 }), { status: 201 })
    }
    return new Response(JSON.stringify({ iso_code: 'GB', low_risk_numbers_enabled: enabled,
      high_risk_special_numbers_enabled: false, high_risk_tollfraud_numbers_enabled: false }))
  } }
  return { provider, requests }
}

test('voice setup enables domestic low-risk dialing and verifies the account result', async () => {
  const { provider, requests } = context()
  await ensureDomesticVoiceDialing(provider, 'GB')
  assert.equal(requests.length, 3)
  assert.equal(requests[1]?.url, 'https://voice.twilio.com/v1/DialingPermissions/BulkCountryUpdates')
  assert.deepEqual(requests[1]?.update, [{ iso_code: 'GB', low_risk_numbers_enabled: 'true',
    high_risk_special_numbers_enabled: 'false', high_risk_tollfraud_numbers_enabled: 'false' }])
  assert.equal(await domesticVoiceDialingReady(provider, 'GB'), true)
  await ensureDomesticVoiceDialing(provider, 'GB')
  assert.equal(requests.filter((request) => request.method === 'POST').length, 1)
})

test('a lost provider response is reconciled by read; an unconfirmed update is refused', async () => {
  const lost = context({ lostPost: true })
  await ensureDomesticVoiceDialing(lost.provider, 'GB')
  assert.equal(lost.requests.length, 3)
  const refused = context({ apply: false })
  await assert.rejects(ensureDomesticVoiceDialing(refused.provider, 'GB'),
    /SMS provider operation unavailable/)
  assert.equal(await domesticVoiceDialingReady(refused.provider, 'GB'), false)
})

test('the global voice credential is restricted to dialing permission routes', async () => {
  const { provider, requests } = context()
  await assert.rejects(smsProviderRequest(provider, 'voice', '/v1/Calls'),
    /SMS provider operation unavailable/)
  await assert.rejects(smsProviderRequest(provider, 'voice', '/v1/DialingPermissions/Countries/US',
    { method: 'POST' }), /SMS provider operation unavailable/)
  assert.equal(requests.length, 0)
})
