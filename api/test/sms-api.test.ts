import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import test from 'node:test'
import { SmsDirectorySchema, SmsInventorySchema, SmsStatusSchema } from '@nessie/schemas'
import { createSmsApiFixture } from './sms-api-fixture.js'

test('real auth and SMS routes expose provider management while UOA quotes are unavailable', { timeout: 60000 }, async () => {
  const fixture = await createSmsApiFixture()
  try {
    const owner = { authorization: `Bearer ${fixture.ownerToken}` }
    const member = { authorization: `Bearer ${fixture.memberToken}` }
    const status = await fixture.app.inject({ url: '/api/sms/status', headers: owner })
    assert.equal(status.statusCode, 200)
    assert.deepEqual(SmsStatusSchema.parse(status.json().data), { configured: true, quotation: 'unavailable',
      hostedIdentity: 'unavailable', geoPermissionManagement: 'console' })
    assert.equal((await fixture.app.inject({ url: '/api/sms/status' })).statusCode, 401)
    assert.equal((await fixture.app.inject({ url: '/api/sms/directory', headers: member })).statusCode, 403)
    const directory = SmsDirectorySchema.parse((await fixture.app.inject({ url: '/api/sms/directory', headers: owner })).json().data)
    assert.equal(directory.numbers[0]?.agentName, null)
    assert.equal(directory.applications[0]?.verification.state, 'not-required')
    const team = await fixture.app.inject({ url: `/api/sms/teams/${fixture.team.id}`, headers: member })
    assert.equal(team.statusCode, 200)
    const teamData = SmsDirectorySchema.parse(team.json().data)
    assert.equal(teamData.businesses.length, 0)
    assert.equal(teamData.applications.length, 0)
    assert.equal(teamData.numbers[0]?.canManage, false)
    const inventory = await fixture.app.inject({ url: `/api/sms/applications/${fixture.application.id}/inventory`, headers: owner })
    const quote = SmsInventorySchema.parse(inventory.json().data)
    assert.equal(quote.monthlyQuote, null)
    assert.equal(quote.quotation, 'unavailable')
    assert.equal(quote.numbers[0]?.mobile, true)
    assert.equal(fixture.transport.requests.some((row) => row.path.includes('/Pricing') || row.path.includes('/Countries/GB')), false)
    await fixture.prisma.organizationMember.update({ where: { organizationId_userId: {
      organizationId: fixture.organization.id, userId: fixture.owner.id,
    } }, data: { role: 'member' } })
    assert.equal((await fixture.app.inject({ url: '/api/sms/directory', headers: owner })).statusCode, 403,
      'An existing owner token cannot preserve revoked management authority')
  } finally { await fixture.close() }
})

test('new business starts a legal draft; partial draft differs from validated continuation', { timeout: 60000 }, async () => {
  const fixture = await createSmsApiFixture()
  try {
    const headers = { authorization: `Bearer ${fixture.ownerToken}`, origin: 'http://localhost:5455' }
    const created = await fixture.app.inject({ method: 'POST', url: '/api/sms/applications', headers,
      payload: { country: 'GB', newBusiness: true } })
    assert.equal(created.statusCode, 200, created.body)
    const id = created.json().data.id
    const partial = await fixture.app.inject({ method: 'POST', url: `/api/sms/applications/${id}/draft`, headers,
      payload: { revision: 0, fields: { business_name: '' }, documentIds: [] } })
    assert.equal(partial.statusCode, 200, partial.body)
    const invalid = await fixture.app.inject({ method: 'POST', url: `/api/sms/applications/${id}/save`, headers,
      payload: { revision: 1, fields: { business_name: '' }, documentIds: [] } })
    assert.equal(invalid.statusCode, 400, invalid.body)
    const address = await fixture.app.inject({ method: 'POST', url: `/api/sms/applications/${id}/addresses`, headers,
      payload: { idempotencyKey: randomUUID(), customerName: 'Legal example', street: '1 Example Street',
        city: 'London', region: 'London', postalCode: 'SW1A 1AA', country: 'GB' } })
    assert.equal(address.statusCode, 200, address.body)
    const document = await fixture.app.inject({ method: 'POST', url: `/api/sms/applications/${id}/documents`, headers,
      payload: { revision: 1, name: 'Registered address', kind: 'address',
        attributes: { address_sids: [address.json().data.id] } } })
    assert.equal(document.statusCode, 200, document.body)
    const valid = await fixture.app.inject({ method: 'POST', url: `/api/sms/applications/${id}/save`, headers,
      payload: { revision: 2, fields: { business_name: 'Legal example' }, documentIds: [document.json().data.id] } })
    assert.equal(valid.statusCode, 200, valid.body)
    const application = await fixture.prisma.smsApplication.findUniqueOrThrow({ where: { id },
      include: { business: true } })
    assert.deepEqual(application.business.details, { business_name: 'Legal example' })
    fixture.transport.controls.loseNext = 'end-user'
    const submit = await fixture.app.inject({ method: 'POST', url: `/api/sms/applications/${id}/submit`, headers,
      payload: { revision: 3, idempotencyKey: randomUUID(), contactEmail: 'legal@example.test' } })
    assert.equal(submit.statusCode, 200, submit.body)
    assert.equal(submit.json().data.state, 'uncertain')
    const recovered = await fixture.app.inject({ method: 'POST',
      url: `/api/sms/operations/${submit.json().data.operationId}/reconcile`, headers })
    assert.equal(recovered.statusCode, 200, recovered.body)
    assert.equal(recovered.json().data.state, 'succeeded')
    assert.equal(fixture.transport.requests.filter((row) => row.method === 'POST'
      && row.path.endsWith('/EndUsers')).length, 1, 'Lost response must not create another legal end user')
    assert.equal((await fixture.prisma.smsApplication.findUniqueOrThrow({ where: { id } })).status, 'pending')
  } finally { await fixture.close() }
})

test('real webhook validates exact URL and every original form field, refusing duplicates', { timeout: 60000 }, async () => {
  const fixture = await createSmsApiFixture()
  try {
    const fields: Record<string, string> = Object.create(null) as Record<string, string>
    Object.assign(fields, { AccountSid: fixture.transport.provider.config.accountSid,
      MessageSid: 'SM' + randomUUID().replaceAll('-', ''), From: '+447700900999', To: fixture.number.number,
      Body: 'hello', NumMedia: '0' })
    fields.__proto__ = 'original-prototype-field'
    const path = `/api/comms/webhooks/sms/inbound?allocation=${fixture.allocation.id}`
    const url = `https://sms-api.example.test${path}`
    const sign = (base: string) => createHmac('sha1', fixture.transport.provider.config.webhookAuthToken)
      .update(Object.keys(fields).sort().reduce((value, key) => value + key + fields[key], base)).digest('base64')
    const payload = new URLSearchParams(fields).toString()
    const headers = { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': sign(url),
      // eslint-disable-next-line no-restricted-syntax -- Hostile fixture proves forwarded origin is ignored.
      'x-forwarded-host': 'untrusted.example.test', 'x-forwarded-proto': 'http' }
    const accepted = await fixture.app.inject({ method: 'POST', url: path, headers, payload })
    assert.equal(accepted.statusCode, 200, accepted.body)
    const receipt = await fixture.prisma.smsReceipt.findFirstOrThrow({ where: { messageSid: fields.MessageSid } })
    assert.equal((receipt.fields as Record<string, unknown>).__proto__, fields.__proto__)
    const duplicate = await fixture.app.inject({ method: 'POST', url: path, headers, payload: payload + '&Body=second' })
    assert.equal(duplicate.statusCode, 400)
    const forged = await fixture.app.inject({ method: 'POST', url: path,
      headers: { ...headers, 'x-twilio-signature': sign(`http://untrusted.example.test${path}`) }, payload })
    assert.equal(forged.statusCode, 403)
  } finally { await fixture.close() }
})
