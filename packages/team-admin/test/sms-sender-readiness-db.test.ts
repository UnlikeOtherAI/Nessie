import assert from 'node:assert/strict'
import test from 'node:test'
import { withSmsNumber } from './sms-domain-support.js'
import { documentedSmsSenderReadiness } from '../src/sms-sender-readiness.js'

test('documented domestic registration does not imply unsupported country or non-SMS readiness',
  { timeout: 30000 }, async () => withSmsNumber(async (fixture) => {
  let sms = true
  fixture.deps.provider.fetchImpl = async () => new Response(JSON.stringify({ sid: fixture.number.providerSid,
    account_sid: fixture.number.accountSid, phone_number: fixture.number.number, capabilities: { sms } }))
  const ready = documentedSmsSenderReadiness(fixture.prisma, fixture.deps.provider)
  const input = { numberId: fixture.number.id, country: fixture.number.country,
    providerSid: fixture.number.providerSid!, serviceSid: 'MG' + 'a'.repeat(32) }
  assert.equal(await ready(input), true)
  sms = false
  assert.equal(await ready(input), false)
  sms = true
  assert.equal(await ready({ ...input, country: 'US' }), false)
  assert.equal(await ready({ ...input, providerSid: 'PN' + 'b'.repeat(32) }), false)
}))
