import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import test from 'node:test'
import { SmsCountryChoicesSchema, SmsDirectorySchema, SmsInventorySchema, SmsRegisterLookupSchema, SmsStatusSchema } from '@nessie/schemas'
import { createSmsApiFixture } from './sms-api-fixture.js'
import { lockSmsNumber } from '@nessie/team-admin'
// These real HTTP suites share one server module graph. Each case creates its own app, sessions and data.
import './sms-inbox-api.cases.js'
import './sms-payment-cancellation-api.cases.js'
import './sms-unconfigured-api.cases.js'

test('real auth and SMS routes expose provider management while UOA quotes are unavailable', { timeout: 60000 }, async () => {
  const fixture = await createSmsApiFixture()
  try {
    const owner = { authorization: `Bearer ${fixture.ownerToken}` }
    const member = { authorization: `Bearer ${fixture.memberToken}` }
    const status = await fixture.app.inject({ url: '/api/v1/comms/sms-administration/status', headers: owner })
    assert.equal(status.statusCode, 200)
    assert.deepEqual(SmsStatusSchema.parse(status.json().data), { configured: true, quotation: 'unavailable',
      hostedIdentity: 'unavailable', geoPermissionManagement: 'console' })
    assert.equal((await fixture.app.inject({ url: '/api/v1/comms/sms-administration/status' })).statusCode, 401)
    assert.equal((await fixture.app.inject({ url: '/api/v1/comms/sms-administration/directory', headers: member })).statusCode, 403)
    const choicesUrl = '/api/v1/comms/sms-administration/countries/CZ/choices'
    assert.equal((await fixture.app.inject({ url: choicesUrl, headers: member })).statusCode, 403)
    assert.equal((await fixture.app.inject({ url: '/api/v1/comms/sms-administration/countries/cz/choices', headers: owner })).statusCode, 400)
    const choices = await fixture.app.inject({ url: choicesUrl, headers: owner })
    assert.equal(choices.statusCode, 200)
    assert.deepEqual(SmsCountryChoicesSchema.parse(choices.json().data), { country: 'CZ', incomplete: true, types: [
      { numberType: 'mobile', addressPolicy: 'unknown', sms: true, voice: false },
      { numberType: 'national', addressPolicy: 'unknown', sms: false, voice: true },
    ] })
    const directory = SmsDirectorySchema.parse((await fixture.app.inject({ url: '/api/v1/comms/sms-administration/directory', headers: owner })).json().data)
    assert.equal(directory.numbers[0]?.agentName, null)
    assert.equal(directory.applications[0]?.verification.state, 'not-required')
    const team = await fixture.app.inject({ url: `/api/v1/comms/sms-administration/teams/${fixture.team.id}`, headers: member })
    assert.equal(team.statusCode, 200)
    const teamData = SmsDirectorySchema.parse(team.json().data)
    assert.equal(teamData.businesses.length, 0)
    assert.equal(teamData.applications.length, 0)
    assert.equal(teamData.numbers[0]?.canManage, false)
    const inventory = await fixture.app.inject({
      url: `/api/v1/comms/sms-administration/applications/${fixture.application.id}/inventory?allowCalls=false`, headers: owner,
    })
    const quote = SmsInventorySchema.parse(inventory.json().data)
    assert.equal(quote.monthlyQuote, null)
    assert.equal(quote.quotation, 'unavailable')
    assert.equal(quote.numbers[0]?.mobile, true)
    assert.equal(fixture.transport.requests.some((row) => row.path.includes('/Pricing') || row.path.includes('/Countries/GB')), false)
    const register = await fixture.app.inject({ url: '/api/v1/comms/sms-administration/registers/CZ/00006947', headers: owner })
    assert.equal(register.statusCode, 200, register.body)
    assert.equal(SmsRegisterLookupSchema.parse(register.json().data).match?.legalName, 'Ministerstvo financí')
    const unknown = await fixture.app.inject({ url: '/api/v1/comms/sms-administration/registers/CZ/12345678', headers: owner })
    assert.deepEqual(unknown.json().data, { match: null })
    assert.equal((await fixture.app.inject({ url: '/api/v1/comms/sms-administration/registers/CZ/00006947', headers: member })).statusCode, 403,
      'Only somebody who may apply for a number may ask a register')
    assert.equal((await fixture.app.inject({ url: '/api/v1/comms/sms-administration/registers/cz/1', headers: owner })).statusCode, 400)
    const mutationHeaders = { ...owner, origin: 'http://localhost:5455' }
    const allocated = await fixture.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: fixture.number.id } })
    const accessPath = `/api/v1/comms/sms-administration/endpoints/${allocated.endpointId}/inbox-access`
    assert.equal((await fixture.app.inject({ method: 'POST', url: accessPath,
      headers: mutationHeaders, payload: {} })).statusCode, 200, 'An existing owner grant is an idempotent setup step')
    assert.equal((await fixture.app.inject({ method: 'POST', url: accessPath,
      headers: { ...member, origin: 'http://localhost:5455' }, payload: {} })).statusCode, 403,
    'A member cannot use the number creator repair')
    const routing = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/numbers/${fixture.number.id}/routing`,
      headers: mutationHeaders, payload: { revision: 0, idempotencyKey: randomUUID() } })
    assert.equal(routing.statusCode, 200, routing.body)
    assert.equal(routing.json().data.state, 'succeeded')
    assert.equal((await fixture.prisma.smsNumber.findUniqueOrThrow({ where: { id: fixture.number.id } })).status, 'active')
    const pause = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/numbers/${fixture.number.id}/pause`,
      headers: mutationHeaders, payload: { revision: 1, paused: true } })
    assert.equal(pause.statusCode, 200, pause.body)
    const messaging = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/numbers/${fixture.number.id}/messaging`,
      headers: mutationHeaders, payload: { revision: 2, idempotencyKey: randomUUID(),
        smartEncoding: true, validityPeriod: 3600 } })
    assert.equal(messaging.statusCode, 200, messaging.body)
    assert.equal(messaging.json().data.state, 'succeeded')
    assert.equal((await fixture.prisma.smsNumber.findUniqueOrThrow({ where: { id: fixture.number.id } })).status, 'paused',
      'Changing or reconciling routing settings cannot undo an explicit pause')
    await fixture.prisma.organizationMember.update({ where: { organizationId_userId: {
      organizationId: fixture.organization.id, userId: fixture.owner.id,
    } }, data: { role: 'member' } })
    assert.equal((await fixture.app.inject({ url: '/api/v1/comms/sms-administration/directory', headers: owner })).statusCode, 403,
      'An existing owner token cannot preserve revoked management authority')
  } finally { await fixture.close() }
})

test('new business starts a legal draft; partial draft differs from validated continuation', { timeout: 60000 }, async () => {
  const fixture = await createSmsApiFixture()
  try {
    const headers = { authorization: `Bearer ${fixture.ownerToken}`, origin: 'http://localhost:5455' }
    const created = await fixture.app.inject({ method: 'POST', url: '/api/v1/comms/sms-administration/applications', headers,
      payload: { country: 'GB', newBusiness: true } })
    assert.equal(created.statusCode, 200, created.body)
    const id = created.json().data.id
    const partial = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${id}/draft`, headers,
      payload: { revision: 0, fields: { business_name: '' }, documentIds: [], registeredCountry: 'GB' } })
    assert.equal(partial.statusCode, 200, partial.body)
    const invalid = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${id}/save`, headers,
      payload: { revision: 1, fields: { business_name: '' }, documentIds: [] } })
    assert.equal(invalid.statusCode, 400, invalid.body)
    const invalidAddressKey = randomUUID()
    const beforeAddressRequests = fixture.transport.requests.length
    const invalidAddress = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${id}/addresses`, headers,
      payload: { idempotencyKey: invalidAddressKey, customerName: 'Legal example', street: '1 Example Street',
        city: 'London', region: '', postalCode: 'SW1A 1AA', country: 'GB' } })
    assert.equal(invalidAddress.statusCode, 400, invalidAddress.body)
    assert.equal(invalidAddress.json().error.code, 'VALIDATION_ERROR')
    assert.equal(fixture.transport.requests.length, beforeAddressRequests, 'Invalid addresses never dispatch')
    assert.equal(await fixture.prisma.smsOperation.count({ where: { key: invalidAddressKey } }), 0,
      'Invalid addresses never claim an idempotent operation')
    const address = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${id}/addresses`, headers,
      payload: { idempotencyKey: randomUUID(), customerName: 'Legal example', street: '1 Example Street',
        city: 'London', region: 'London', postalCode: 'SW1A 1AA', country: 'GB' } })
    assert.equal(address.statusCode, 200, address.body)
    const document = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${id}/documents`, headers,
      payload: { revision: 1, name: 'Registered address', kind: 'address',
        attributes: { address_sids: [address.json().data.id] } } })
    assert.equal(document.statusCode, 200, document.body)
    const valid = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${id}/save`, headers,
      payload: { revision: 2, fields: { business_name: 'Legal example' }, documentIds: [document.json().data.id] } })
    assert.equal(valid.statusCode, 200, valid.body)
    const application = await fixture.prisma.smsApplication.findUniqueOrThrow({ where: { id },
      include: { business: true } })
    // The registered country is the business's own fact, kept beside its answers for later applications.
    assert.deepEqual(application.business.details, { business_name: 'Legal example', country: 'GB' })
    fixture.transport.controls.loseNext = 'end-user'
    const submit = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${id}/submit`, headers,
      payload: { revision: 3, idempotencyKey: randomUUID(), contactEmail: 'legal@example.test' } })
    assert.equal(submit.statusCode, 200, submit.body)
    assert.equal(submit.json().data.state, 'uncertain')
    const recovered = await fixture.app.inject({ method: 'POST',
      url: `/api/v1/comms/sms-administration/operations/${submit.json().data.operationId}/reconcile`, headers, payload: {} })
    assert.equal(recovered.statusCode, 200, recovered.body)
    assert.equal(recovered.json().data.state, 'succeeded')
    assert.equal(fixture.transport.requests.filter((row) => row.method === 'POST'
      && row.path.endsWith('/EndUsers')).length, 1, 'Lost response must not create another legal end user')
    assert.equal((await fixture.prisma.smsApplication.findUniqueOrThrow({ where: { id } })).status, 'pending')
    const directory = SmsDirectorySchema.parse((await fixture.app.inject({ url: '/api/v1/comms/sms-administration/directory', headers }))
      .json().data)
    const publicBusiness = directory.businesses.find((row) => row.id === application.businessId)!
    const publicDocument = publicBusiness.documents.find((row) => row.id === document.json().data.id)
    assert.deepEqual(publicDocument?.attributes.address_sids,
      [address.json().data.id], 'Public evidence references the same-business local address')
    assert.ok(publicBusiness.addresses.some((row) => row.id === address.json().data.id))
    const storedDocument = await fixture.prisma.smsDocument.findUniqueOrThrow({
      where: { id: document.json().data.id },
    })
    const storedAddress = await fixture.prisma.smsAddress.findUniqueOrThrow({ where: { id: address.json().data.id } })
    assert.deepEqual((storedDocument.attributes as Record<string, unknown>).address_sids, [storedAddress.providerSid],
      'Provider attributes remain unchanged in durable storage')
    assert.equal(directory.applications.find((row) => row.id === id)?.operation, null,
      'A successful recovered submission hides its obsolete uncertain state')
    const cz = await fixture.app.inject({ method: 'POST', url: '/api/v1/comms/sms-administration/applications', headers,
      payload: { country: 'CZ', businessId: application.businessId } })
    assert.equal(cz.statusCode, 200, cz.body)
    const czId = cz.json().data.id
    const continuation = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${czId}/save`, headers,
      payload: { revision: 0, fields: { business_name: 'Legal example' }, documentIds: [document.json().data.id] } })
    assert.equal(continuation.statusCode, 200, continuation.body)
    fixture.transport.controls.compliant = false
    const noncompliant = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${czId}/submit`, headers,
      payload: { revision: 1, idempotencyKey: randomUUID(), contactEmail: 'legal@example.test' } })
    assert.equal(noncompliant.statusCode, 200, noncompliant.body)
    assert.equal(noncompliant.json().data.state, 'failed')
    const rejected = await fixture.prisma.smsApplication.findUniqueOrThrow({ where: { id: czId } })
    assert.deepEqual(rejected.issues, [
      { key: 'address', message: 'Provide accepted evidence for the registered business address.'
        + ' Choose the accepted business address.' },
    ])
    assert.equal(rejected.status, 'draft', 'A failed evaluation must not submit or approve the bundle')
    // Simulate an already saved evaluation from before document attribute scoping was corrected.
    await fixture.prisma.smsApplication.update({ where: { id: czId }, data: { issues: [
      { key: 'address', message: 'Provide accepted evidence for the registered business address.' },
      { key: 'address_sids', message: 'Choose the accepted business address.' },
    ] } })
    const writesBeforeRefresh = fixture.transport.requests.filter((row) => row.method === 'POST').length
    const feedbackRefresh = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${czId}/refresh`,
      headers, payload: {} })
    assert.equal(feedbackRefresh.statusCode, 200, feedbackRefresh.body)
    const recoveredFeedback = await fixture.prisma.smsApplication.findUniqueOrThrow({ where: { id: czId } })
    assert.deepEqual(recoveredFeedback.issues, rejected.issues, 'Reopening recovers the saved evaluation scope')
    assert.equal(fixture.transport.requests.filter((row) => row.method === 'POST').length, writesBeforeRefresh,
      'Recovering feedback reads the evaluation without submitting or evaluating again')
    const sameDraft = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${czId}/draft`, headers,
      payload: { revision: recoveredFeedback.revision, fields: recoveredFeedback.fields,
        documentIds: recoveredFeedback.documentIds, contactEmail: 'updated@example.test' } })
    assert.equal(sameDraft.statusCode, 200, sameDraft.body)
    const unchanged = await fixture.prisma.smsApplication.findUniqueOrThrow({ where: { id: czId } })
    assert.deepEqual(unchanged.issues, rejected.issues, 'Contact and no-op saves retain applicable feedback')
    const corrected = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${czId}/draft`, headers,
      payload: { revision: unchanged.revision, fields: { business_name: 'Corrected legal example' },
        documentIds: unchanged.documentIds } })
    assert.equal(corrected.statusCode, 200, corrected.body)
    const correctedDraft = await fixture.prisma.smsApplication.findUniqueOrThrow({ where: { id: czId } })
    assert.deepEqual(correctedDraft.issues, [], 'An earlier evaluation never describes changed evidence')
    await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${czId}/refresh`, headers, payload: {} })
    const afterRefresh = await fixture.prisma.smsApplication.findUniqueOrThrow({ where: { id: czId } })
    assert.deepEqual(afterRefresh.issues, [], 'Checking the old bundle cannot restore obsolete draft errors')
    // Cancelling a draft deletes its provider bundle; the business can then apply again for the country.
    const cancelDraft = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${czId}/cancel`,
      headers, payload: { revision: afterRefresh.revision } })
    assert.equal(cancelDraft.statusCode, 200, cancelDraft.body)
    const cancelledDraft = await fixture.prisma.smsApplication.findUniqueOrThrow({ where: { id: czId } })
    assert.equal(cancelledDraft.status, 'cancelled')
    assert.ok(cancelledDraft.cancelledAt)
    assert.equal(fixture.transport.requests.filter((row) => row.method === 'DELETE'
      && row.path.endsWith('/Bundles/' + rejected.bundleSid)).length, rejected.bundleSid ? 1 : 0)
    const again = await fixture.app.inject({ method: 'POST', url: '/api/v1/comms/sms-administration/applications', headers,
      payload: { country: 'CZ', businessId: application.businessId } })
    assert.equal(again.statusCode, 200, again.body)
    assert.notEqual(again.json().data.id, czId, 'A new application replaces the cancelled one, which stays as history')
    // A bundle under review can be neither deleted nor withdrawn: the cancellation is Nessie's alone.
    const pending = await fixture.prisma.smsApplication.findUniqueOrThrow({ where: { id } })
    const deletes = fixture.transport.requests.filter((row) => row.method === 'DELETE').length
    const cancelPending = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${id}/cancel`,
      headers, payload: { revision: pending.revision } })
    assert.equal(cancelPending.statusCode, 200, cancelPending.body)
    assert.equal(fixture.transport.requests.filter((row) => row.method === 'DELETE').length, deletes)
    const refreshed = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${id}/refresh`,
      headers, payload: {} })
    assert.equal(refreshed.statusCode, 200, refreshed.body)
    assert.equal((await fixture.prisma.smsApplication.findUniqueOrThrow({ where: { id } })).status, 'cancelled',
      'A later provider decision is no longer applied')
    // An approval a number still uses is never cancelled.
    const used = await fixture.app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${fixture.application.id}/cancel`,
      headers, payload: { revision: fixture.application.revision } })
    assert.equal(used.statusCode, 409, used.body)
    assert.equal(used.json().error.code, 'APPLICATION_IN_USE')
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
    const sign = (base: string, signedFields = fields) =>
      createHmac('sha1', fixture.transport.provider.config.webhookAuthToken)
        .update(Object.keys(signedFields).sort().reduce((value, key) => value + key + signedFields[key], base))
        .digest('base64')
    const payload = new URLSearchParams(fields).toString()
    const headers = { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': sign(url),
      // eslint-disable-next-line no-restricted-syntax -- Hostile fixture proves forwarded origin is ignored.
      'x-forwarded-host': 'untrusted.example.test', 'x-forwarded-proto': 'http' }
    const accepted = await fixture.app.inject({ method: 'POST', url: path, headers, payload })
    assert.equal(accepted.statusCode, 200, accepted.body)
    await fixture.prisma.smsReceipt.findFirstOrThrow({ where: { messageSid: fields.MessageSid } })
    // Branded one-way senders cannot pass UOA phone admission, but their signed
    // callbacks must still be acknowledged and retained as denied receipts.
    await fixture.prisma.smsNumber.update({ where: { id: fixture.number.id }, data: { status: 'active' } })
    await fixture.prisma.commsEndpoint.update({ where: { id: fixture.allocation.endpointId },
      data: { status: 'active' } })
    const brandedSid = 'SM' + randomUUID().replaceAll('-', '')
    const fetchProvider = fixture.transport.provider.fetchImpl
    fixture.transport.provider.fetchImpl = async (request, init) => {
      const response = await fetchProvider(request, init)
      if (!String(request).endsWith('/Messages/' + brandedSid + '.json')) return response
      return new Response(JSON.stringify({ ...(await response.json() as Record<string, unknown>), from: 'Apple' }),
        { status: response.status })
    }
    const brandedFields = { ...fields, MessageSid: brandedSid, From: 'Apple', Body: 'Verification message' }
    const branded = await fixture.app.inject({ method: 'POST', url: path,
      headers: { ...headers, 'x-twilio-signature': sign(url, brandedFields) },
      payload: new URLSearchParams(brandedFields).toString() })
    assert.equal(branded.statusCode, 200, branded.body)
    const brandedReceipt = await fixture.prisma.smsReceipt.findFirstOrThrow({ where: { messageSid: brandedSid } })
    assert.equal(brandedReceipt.senderAdmissionStatus, 'denied')
    const tampered = new URLSearchParams(fields)
    tampered.set('__proto__', 'changed-after-signing')
    assert.equal((await fixture.app.inject({ method: 'POST', url: path, headers,
      payload: tampered.toString() })).statusCode, 403)
    const duplicate = await fixture.app.inject({ method: 'POST', url: path, headers, payload: payload + '&Body=second' })
    assert.equal(duplicate.statusCode, 400)
    const forged = await fixture.app.inject({ method: 'POST', url: path,
      headers: { ...headers, 'x-twilio-signature': sign(`http://untrusted.example.test${path}`) }, payload })
    assert.equal(forged.statusCode, 403)
  } finally { await fixture.close() }
})

test('overlapping responsible-agent replacements admit one revision and clear atomically',
  { timeout: 60000 }, async () => {
  const fixture = await createSmsApiFixture()
  let release!: () => void, locked!: () => void
  const finish = new Promise<void>((resolve) => { release = resolve })
  const acquired = new Promise<void>((resolve) => { locked = resolve })
  try {
    const hold = fixture.prisma.$transaction(async (tx) => {
      await lockSmsNumber(tx, fixture.number.id); locked(); await finish
    }, { timeout: 20000 })
    await acquired
    const headers = { authorization: `Bearer ${fixture.ownerToken}`, origin: 'http://localhost:5455' }
    const url = `/api/v1/comms/sms-administration/teams/${fixture.team.id}/numbers/${fixture.number.id}`
    const pending = fixture.agents.map((agent) => fixture.app.inject({ method: 'POST', url, headers,
      payload: { revision: 0, agentId: agent.id, mode: 'on_request' } }))
    const started = Date.now()
    while (true) {
      const waiting = await fixture.prisma.$queryRaw<{ count: bigint }[]>`
        SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
        AND objid = (hashtext(${`sms-number:${fixture.number.id}`})::bigint & 4294967295)::oid`
      if (Number(waiting[0]!.count) === 2) break
      if (Date.now() - started > 10000) throw new Error('Both requests failed to reach number lock')
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    release(); await hold
    const results = await Promise.all(pending)
    assert.deepEqual(results.map((row) => row.statusCode).sort(), [200, 409])
    assert.equal(await fixture.prisma.commsEndpointAgentAccess.count({ where: {
      endpointId: fixture.allocation.endpointId,
    } }), 1)
    const clear = await fixture.app.inject({ method: 'POST', url, headers,
      payload: { revision: 1, agentId: null, mode: 'on_request' } })
    assert.equal(clear.statusCode, 200, clear.body)
    assert.equal(await fixture.prisma.commsEndpointAgentAccess.count({ where: {
      endpointId: fixture.allocation.endpointId,
    } }), 0)
    assert.equal((await fixture.prisma.smsNumber.findUniqueOrThrow({ where: { id: fixture.number.id } })).revision, 2)
  } finally { release(); await fixture.close() }
})
