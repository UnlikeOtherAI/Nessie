import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { SmsStatusSchema } from '@nessie/schemas'
import { createSmsApiFixture } from './sms-api-fixture.js'

test('a server without the SMS provider says so before any administration check', { timeout: 60000 }, async () => {
  const fixture = await createSmsApiFixture({ configured: false })
  try {
    const owner = { authorization: `Bearer ${fixture.ownerToken}` }
    const member = { authorization: `Bearer ${fixture.memberToken}` }
    const status = await fixture.app.inject({ url: '/api/sms/status', headers: member })
    assert.equal(status.statusCode, 200)
    assert.deepEqual(SmsStatusSchema.parse(status.json().data), { configured: false, quotation: 'unavailable',
      hostedIdentity: 'unavailable', geoPermissionManagement: 'console' })
    assert.equal((await fixture.app.inject({ url: '/api/sms/status' })).statusCode, 401)
    assert.equal((await fixture.app.inject({ url: '/api/sms/directory' })).statusCode, 401)
    assert.equal((await fixture.app.inject({ url: '/api/sms/countries/GB/choices' })).statusCode, 401)
    // A member is refused for the same reason as an owner: there is nothing to administer yet,
    // and the answer does not depend on who asked.
    for (const headers of [owner, member]) {
      for (const url of ['/api/sms/directory', '/api/sms/countries', '/api/sms/countries/GB', '/api/sms/countries/GB/choices',
        `/api/sms/applications/${fixture.application.id}/inventory`, `/api/sms/teams/${fixture.team.id}`]) {
        const response = await fixture.app.inject({ url, headers })
        assert.equal(response.statusCode, 503, url)
        assert.equal(response.json().error.code, 'SMS_NOT_CONFIGURED', url)
      }
    }
    const release = await fixture.app.inject({ method: 'POST', url: `/api/sms/numbers/${fixture.number.id}/release`,
      headers: { ...owner, origin: 'http://localhost:5455' }, payload: { revision: 0, idempotencyKey: randomUUID() } })
    assert.equal(release.statusCode, 503)
    assert.equal(release.json().error.code, 'SMS_NOT_CONFIGURED')
    const number = await fixture.prisma.smsNumber.findUniqueOrThrow({ where: { id: fixture.number.id } })
    assert.equal(number.status, 'setup')
    assert.deepEqual(fixture.transport.requests, [], 'No provider request without the provider runtime')
  } finally { await fixture.close() }
})

test('a responsible agent is not saved when its prepaid consent cannot be recorded', { timeout: 60000 }, async () => {
  const fixture = await createSmsApiFixture()
  try {
    const headers = { authorization: `Bearer ${fixture.ownerToken}`, origin: 'http://localhost:5455' }
    const url = `/api/sms/teams/${fixture.team.id}/numbers/${fixture.number.id}`
    // The fixture has no UOA SMS machine authority, as a server without UOA_SMS_RUNTIME_APP_KEY_NESSIE.
    const refused = await fixture.app.inject({ method: 'POST', url, headers,
      payload: { revision: 0, agentId: fixture.agents[0]!.id, mode: 'auto', prepaidConsent: true } })
    assert.equal(refused.statusCode, 503, refused.body)
    assert.equal(refused.json().error.code, 'PREPAID_UNAVAILABLE')
    assert.equal(await fixture.prisma.commsEndpointAgentAccess.count({ where: {
      endpointId: fixture.allocation.endpointId } }), 0, 'Nothing is half-saved')
    const number = await fixture.prisma.smsNumber.findUniqueOrThrow({ where: { id: fixture.number.id } })
    assert.equal(number.revision, 0)
    assert.equal(await fixture.prisma.smsOperation.count({ where: {
      numberId: fixture.number.id, kind: 'prepaid' } }), 0)
  } finally { await fixture.close() }
})
