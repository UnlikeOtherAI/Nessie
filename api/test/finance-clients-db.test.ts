import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { FinanceClientCapabilitiesSchema, FinanceClientPageSchema, FinanceClientResolutionSchema,
  type FinanceClientRef } from '@nessie/schemas'
import { createFinanceClientFixture, financeNamespaceDbAvailable } from './finance-clients-fixture.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
dbTest('Finance API reads only the selected team as the viewer, paginates homonyms and resolves exact IDs', async t => {
  const f = await createFinanceClientFixture()
  t.after(f.close)
  const capability = await f.app.inject({ url: '/api/finance/clients/capabilities' })
  assert.equal(capability.statusCode, 200)
  const data = FinanceClientCapabilitiesSchema.parse(capability.json().data)
  assert.equal(data.state, 'ready')
  if (data.state !== 'ready') return
  assert.deepEqual(data.roles.map(role => role.role), ['business', 'person'])
  const search = (extra = '') => '/api/finance/clients?role=business&authorityBindingId='
    + data.binding.authorityBindingId + extra
  const page = await f.app.inject({ url: search('&query=Harbour') })
  assert.equal(page.statusCode, 200)
  const first = FinanceClientPageSchema.parse(page.json().data)
  assert.equal(first.coverage, 'page')
  assert.deepEqual(first.records.map(row => row.displayName), ['Harbour Studio', 'Harbour Studio'])
  assert.notDeepEqual(first.records[0]!.reference, first.records[1]!.reference)
  assert.equal(first.provenance.financialRecords, 'unavailable')
  assert.ok(first.nextCursor)
  const next = await f.app.inject({ url: search('&query=Harbour&cursor=' + encodeURIComponent(first.nextCursor!)) })
  assert.equal(next.statusCode, 200)
  const second = FinanceClientPageSchema.parse(next.json().data)
  assert.equal(second.coverage, 'exhausted')
  assert.equal(second.records[0]?.reference.nativeRecordId, 'record-3')
  const resolve = (reference: FinanceClientRef) => '/api/finance/clients/resolve?'
    + new URLSearchParams(reference).toString()
  const selected = first.records[1]!.reference
  const exact = await f.app.inject({ url: resolve(selected) })
  assert.equal(exact.statusCode, 200)
  assert.equal(FinanceClientResolutionSchema.parse(exact.json().data).client.reference.nativeRecordId, 'record-2')
  assert.ok(f.calls.every(call => call.teamId === f.team.id && call.viewerId === f.state.actor.actor.actorId
    && call.subject === f.state.actor.actionContext.uoaIdentity?.subject), 'current viewer, never sync identity')
  const callsBefore = f.calls.length
  for (const change of [{ teamId: f.sibling.id }, { organizationId: randomUUID() },
    { authorityBindingId: randomUUID() }]) {
    const response = await f.app.inject({ url: resolve({ ...selected, ...change }) })
    assert.ok([404, 409].includes(response.statusCode))
    assert.equal(f.calls.length, callsBefore, 'forged scope/binding makes no provider read')
  }
  const arbitrary = await f.app.inject({ url: resolve({ ...selected, nativeObjectId: 'native-location' }) })
  assert.equal(arbitrary.statusCode, 409)
  assert.equal(f.calls.slice(callsBefore).some(call => call.tool === 'crm_record_get'), false)
  const oldReference = { ...selected }
  await f.prisma.commsCrmAuthority.update({ where: { id: f.authority.id }, data: { updatedAt: new Date(2030, 0, 1) } })
  f.state.recordVersion = 5
  const revised = await f.app.inject({ url: resolve(oldReference) })
  assert.equal(revised.statusCode, 200)
  const refreshed = FinanceClientResolutionSchema.parse(revised.json().data)
  assert.deepEqual(refreshed.client.reference, oldReference)
  assert.equal(refreshed.client.recordVersion, '5')
  assert.notEqual(refreshed.provenance.authorityVersion, first.provenance.authorityVersion)
  assert.equal((await f.app.inject({ url: search('&query=Harbour&cursor='
    + encodeURIComponent(first.nextCursor!)) })).statusCode, 409, 'page observations do not mix revisions')
  f.state.actor = await f.human.admit()
  assert.equal((await f.app.inject({ url: resolve(oldReference) })).statusCode, 200, 'same-original refresh is stable')
})

dbTest('denial, outage, incompatible schema, record absence, redaction and rollout remain distinct', async t => {
  const f = await createFinanceClientFixture()
  t.after(f.close)
  const initial = await f.service.capabilities(f.state.actor)
  assert.equal(initial.state, 'ready')
  if (initial.state !== 'ready') return
  const reference: FinanceClientRef = { organizationId: f.org.id, teamId: f.team.id, provider: 'deepcrm',
    authorityBindingId: initial.binding.authorityBindingId,
    nativeObjectId: f.state.companyObjectId, nativeRecordId: 'record-1' }
  const path = (ref = reference) => '/api/finance/clients/resolve?' + new URLSearchParams(ref).toString()
  const missing = await f.app.inject({ url: path({ ...reference, nativeRecordId: 'missing' }) })
  const hidden = await f.app.inject({ url: path({ ...reference, nativeRecordId: 'hidden' }) })
  assert.equal(missing.statusCode, 404)
  assert.equal(hidden.statusCode, 404)
  assert.deepEqual(missing.json(), hidden.json(), 'hidden and nonexistent cannot become an existence oracle')
  f.state.denyEmail = true; f.state.hideName = true
  const redacted = await f.app.inject({ url: path() })
  assert.equal(redacted.statusCode, 200)
  const result = FinanceClientResolutionSchema.parse(redacted.json().data)
  assert.equal(result.client.displayName, null)
  assert.equal(result.client.contactFields.some(field => field.type === 'email'), false)
  for (const marker of ['secret-name', 'private@example.test', '2000000'])
    assert.equal(redacted.body.includes(marker), false)
  assert.equal((await f.app.inject({ url: path({ ...reference, nativeRecordId: 'merged' }) })).statusCode, 409,
    'native merge alias cannot silently change exact record identity')
  assert.equal((await f.app.inject({ url: path({ ...reference, nativeRecordId: 'foreign-object' }) })).statusCode, 404)
  f.state.mode = 'unavailable'
  assert.equal((await f.service.capabilities(f.state.actor)).state, 'unavailable')
  f.state.mode = 'denied'
  assert.equal((await f.service.capabilities(f.state.actor)).state, 'denied')
  for (const [mode, expected] of [['schema-denied', 'denied'], ['unknown-object', 'schema_mismatch'],
    ['schema-error', 'unavailable'], ['archived', 'schema_mismatch']] as const) {
    f.state.mode = mode
    const capability = await f.service.capabilities(f.state.actor)
    assert.equal(capability.state, 'ready')
    if (capability.state === 'ready') assert.ok(capability.roles.every(role => role.state === expected))
  }
  f.state.mode = 'empty'
  const empty = await f.service.search(f.state.actor, { role: 'business',
    authorityBindingId: initial.binding.authorityBindingId, limit: 25 })
  assert.deepEqual(empty.records, [])
  assert.equal(empty.coverage, 'exhausted')
  assert.equal(empty.provenance.financialRecords, 'unavailable', 'empty CRM is not a zero ledger')
  f.state.mode = 'ready'; f.state.primary = 'missing-primary'
  const incompatible = await f.service.capabilities(f.state.actor)
  assert.equal(incompatible.state, 'ready')
  if (incompatible.state === 'ready') assert.ok(incompatible.roles.every(role => role.state === 'schema_mismatch'))
  f.state.primary = 'name'
  await f.prisma.commsCrmAuthority.update({ where: { id: f.authority.id },
    data: { profileModel: { version: 1, objects: { business: f.state.companyObjectId },
      relations: {}, presentations: [] } } })
  const unmapped = await f.service.capabilities(f.state.actor)
  assert.equal(unmapped.state, 'ready')
  if (unmapped.state === 'ready')
    assert.equal(unmapped.roles.find(role => role.role === 'person')?.state, 'unconfigured')
  f.state.actor.actionContext.uoaTeamRoles = {}
  assert.equal((await f.app.inject({ url: path() })).statusCode, 200, 'copied roles cannot revoke canonical membership')
  f.human.state.teamIds = []
  const before = f.calls.length
  assert.equal((await f.app.inject({ url: path() })).statusCode, 403)
  assert.equal(f.calls.length, before)
  f.human.state.teamIds = [f.team.externalTeamId!]
  await f.prisma.user.update({ where: { id: f.state.actor.actor.actorId }, data: { superAdmin: false } })
  assert.equal((await f.app.inject({ url: path() })).statusCode, 403)
  assert.equal(f.calls.length, before, 'pilot removal is live server admission')
  await f.prisma.user.update({ where: { id: f.state.actor.actor.actorId }, data: { superAdmin: true } })
  await f.prisma.commsCrmAuthority.update({ where: { id: f.authority.id }, data: { provider: 'hubspot' } })
  assert.equal((await f.service.capabilities(f.state.actor)).state, 'unsupported')
})
