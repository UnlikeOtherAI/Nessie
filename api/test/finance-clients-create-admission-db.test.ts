import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { FinanceClientCreateAdmissionSchema, type FinanceClientCreateAdmissionQuery } from '@nessie/schemas'
import { createFinanceClientFixture, financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceClientService } from '../src/services/finance-clients/service.js'
import { retireArchivedTeamAccess } from '../src/services/team-archive.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
const ready = async (f: Awaited<ReturnType<typeof createFinanceClientFixture>>) => {
  const capability = await f.service.capabilities(f.state.actor)
  assert.equal(capability.state, 'ready')
  if (capability.state !== 'ready') throw Error('fixture must be ready')
  return { role: 'business' as const, authorityBindingId: capability.binding.authorityBindingId,
    nativeObjectId: f.state.companyObjectId }
}
const url = (query: FinanceClientCreateAdmissionQuery) => '/api/v1/finance/clients/create-admission?'
  + new URLSearchParams(query).toString()

for (const create of ['allowed', 'denied', 'approval_required'] as const) {
  dbTest('HTTP create admission binds current ' + create + ' to exact role/object/viewer without values', async t => {
    const f = await createFinanceClientFixture(); t.after(f.close)
    const query = await ready(f)
    f.state.createDecision = create
    // Copied owner claims cannot replace the original member or the native create decision.
    f.state.actor = { ...f.state.actor, actor: { ...f.state.actor.actor, roles: ['owner'] },
      tenant: { ...f.state.actor.tenant, projectId: randomUUID() },
      actionContext: { ...f.state.actor.actionContext, uoaTeamRoles: {} } }
    f.calls.length = 0
    const response = await f.app.inject({ url: url(query) })
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers['cache-control'], 'private, no-store')
    const admission = FinanceClientCreateAdmissionSchema.parse(response.json().data)
    assert.equal(admission.create, create)
    assert.equal(admission.principalId, f.state.actor.actor.actorId)
    assert.equal(admission.nativeObjectId, query.nativeObjectId)
    assert.equal(admission.binding.authorityBindingId, query.authorityBindingId)
    assert.equal(admission.binding.teamId, f.team.id)
    assert.equal(admission.role, 'business')
    assert.equal(admission.nativeSchemaVersion, f.state.catalogVersion)
    assert.equal(admission.provenance.financialRecords, 'unavailable')
    assert.ok(f.calls.every(call => call.teamId === f.team.id && call.viewerId === admission.principalId
      && call.subject === f.human.identity.subject && ['crm_schema_get', 'crm_record_create_admission'].includes(call.tool)))
    assert.deepEqual(f.calls.filter(call => call.tool === 'crm_record_create_admission').map(call => call.args),
      [{ object_type: 'company' }])
    for (const marker of ['Harbour Studio', 'private@example.test', '2000000', 'turnover', 'canConfigure'])
      assert.equal(response.body.includes(marker), false)
    const person = await f.service.createAdmission(f.state.actor, { ...query, role: 'person',
      nativeObjectId: f.state.personObjectId })
    assert.equal(person.role, 'person'); assert.equal(person.nativeObjectId, f.state.personObjectId)
  })
}

dbTest('unsupported native tool, outage and schema denial do not become create permission', async t => {
  const f = await createFinanceClientFixture(); t.after(f.close)
  const query = await ready(f)
  for (const [mode, status, state] of [['admission-missing', 409, 'unsupported'],
    ['admission-outage', 503, 'unavailable'], ['schema-denied', 403, 'denied']] as const) {
    f.state.mode = mode
    const response = await f.app.inject({ url: url(query) })
    assert.equal(response.statusCode, status)
    assert.equal(response.json().error.details.state, state)
    assert.equal(response.body.includes('"create":"allowed"'), false)
  }
  f.state.mode = 'ready'
  const oldProvider = createFinanceClientService({ ...f.serviceDeps, resolveAuthorityProvider: async input => {
    const provider = await f.serviceDeps.resolveAuthorityProvider!(input)
    return { ...provider, record: async id => { const records = await provider.record(id)
      return { ...records, createAdmission: undefined } } }
  } })
  await assert.rejects(oldProvider.createAdmission(f.state.actor, query),
    { state: 'unsupported', code: 'FINANCE_CLIENT_CREATE_ADMISSION_UNSUPPORTED' })
  await f.prisma.commsCrmAuthority.update({ where: { id: f.authority.id }, data: { provider: 'hubspot' } })
  await assert.rejects(f.service.createAdmission(f.state.actor, query), { state: 'unsupported' })
})

dbTest('exact binding, role object and original principal/team reject before any foreign admission', async t => {
  const f = await createFinanceClientFixture(); t.after(f.close)
  const query = await ready(f), source = f.state.actor
  const before = f.calls.length
  await assert.rejects(f.service.createAdmission(source, { ...query, authorityBindingId: randomUUID() }),
    { state: 'binding_changed' })
  for (const actor of [JSON.parse(JSON.stringify(source)),
    { ...source, actor: { ...source.actor, actorId: randomUUID() } },
    { ...source, tenant: { ...source.tenant, teamId: f.sibling.id } },
    { ...source, tenant: { ...source.tenant, organizationId: randomUUID() } },
    { ...source, actionContext: { ...source.actionContext, uoaIdentity: {
      ...source.actionContext.uoaIdentity!, subject: 'another-principal' } } }])
    await assert.rejects(f.service.createAdmission(actor, query), { code: 'FINANCE_CLIENT_AUTHORITY_DENIED' })
  assert.equal(f.calls.length, before)
  for (const change of [{ nativeObjectId: 'native-location' }, { role: 'person' as const },
    { nativeObjectId: randomUUID() }])
    await assert.rejects(f.service.createAdmission(source, { ...query, ...change }),
      { state: 'source_changed', code: 'FINANCE_CLIENT_OBJECT_CHANGED' })
  assert.equal(f.calls.slice(before).some(call => call.tool !== 'crm_schema_get'), false)
})

dbTest('native object/version mismatch refuses an otherwise allowed result', async t => {
  const f = await createFinanceClientFixture(); t.after(f.close)
  const query = await ready(f)
  f.state.admissionObjectId = randomUUID()
  await assert.rejects(f.service.createAdmission(f.state.actor, query), { state: 'source_changed' })
  f.state.admissionObjectId = null; f.state.admissionSchemaVersion = f.state.catalogVersion + 1
  await assert.rejects(f.service.createAdmission(f.state.actor, query), { state: 'source_changed' })
})

for (const change of ['authority', 'binding', 'catalog', 'schema', 'role', 'object'] as const) {
  dbTest('held admission is refused after current ' + change + ' changes', { timeout: 20000 }, async t => {
    const f = await createFinanceClientFixture(); t.after(f.close)
    const query = await ready(f)
    f.hooks.beforeAdmissionDelivery = async () => {
      if (change === 'authority') await f.prisma.commsCrmAuthority.update({ where: { id: f.authority.id },
        data: { updatedAt: new Date(2030, 0, 1) } })
      if (change === 'binding') await f.prisma.financeClientBinding.update({ where: { id: query.authorityBindingId },
        data: { retiredAt: new Date() } })
      if (change === 'catalog') f.state.catalogVersion++
      if (change === 'schema') f.state.primary = 'email'
      if (change === 'role') await f.prisma.commsCrmAuthority.update({ where: { id: f.authority.id },
        data: { profileModel: { version: 1, objects: { business: f.state.personObjectId },
          relations: {}, presentations: [] } } })
      if (change === 'object') f.state.companyObjectId = randomUUID()
    }
    await assert.rejects(f.service.createAdmission(f.state.actor, query),
      (error: unknown) => ['source_changed', 'schema_mismatch', 'binding_changed']
        .includes((error as { state: string }).state))
    assert.ok(f.calls.every(call => ['crm_schema_get', 'crm_record_create_admission'].includes(call.tool)))
  })
}

for (const failure of ['expiry', 'revocation', 'principal', 'team'] as const) {
  for (const outcome of ['allowed', 'denied', 'error'] as const) {
    dbTest('held ' + outcome + ' delivery consumes original after ' + failure,
      { timeout: 20000 }, async t => {
        const f = await createFinanceClientFixture(); t.after(f.close)
        const query = await ready(f)
        const invalidate = async () => {
          if (failure === 'expiry') f.human.state.now = Date.now() + 120000
          if (failure === 'revocation') await f.prisma.uoaAssuranceCredential.update({
            where: { id: f.human.identity.assuranceCredentialId }, data: { revokedAt: new Date() } })
          if (failure === 'principal') await f.prisma.user.update({ where: { id: f.state.actor.actor.actorId },
            data: { uoaSub: 'changed-' + randomUUID() } })
          if (failure === 'team') await retireArchivedTeamAccess(f.prisma,
            { externalOrgId: f.org.externalOrgId!, externalTeamId: f.team.externalTeamId! })
        }
        let beforeDelivery = 0
        if (outcome === 'error') f.hooks.beforeProviderCall = async tool => {
          if (tool !== 'crm_record_create_admission') return
          beforeDelivery = f.human.state.signedRequests
          await invalidate(); f.state.mode = 'admission-outage'
        }
        else {
          f.state.createDecision = outcome
          f.hooks.beforeAdmissionDelivery = async () => {
            beforeDelivery = f.human.state.signedRequests; await invalidate()
          }
        }
        const response = await f.app.inject({ url: url(query) })
        assert.equal(response.statusCode, failure === 'expiry' ? 503 : 403)
        assert.equal(response.json().error.code, failure === 'expiry'
          ? 'FINANCE_CLIENT_AUTHORITY_UNAVAILABLE' : 'FINANCE_CLIENT_AUTHORITY_DENIED')
        assert.equal(f.human.state.signedRequests, beforeDelivery, 'no original refresh during delivery')
        for (const marker of [query.nativeObjectId, query.authorityBindingId, '"create"', 'Harbour Studio'])
          assert.equal(response.body.includes(marker), false)
      })
  }
}

dbTest('authority changed during the final remote catalog cannot deliver its earlier allowed observation', async t => {
  const f = await createFinanceClientFixture(); t.after(f.close)
  const query = await ready(f)
  let admitted = false, catalogsAfterAdmission = 0
  f.hooks.beforeAdmissionDelivery = async () => { admitted = true }
  f.hooks.beforeProviderCall = async (tool, args) => {
    if (!admitted || tool !== 'crm_schema_get' || args.object_type) return
    if (++catalogsAfterAdmission === 2) await f.prisma.commsCrmAuthority.update({ where: { id: f.authority.id },
      data: { updatedAt: new Date(2030, 0, 1) } })
  }
  await assert.rejects(f.service.createAdmission(f.state.actor, query), { state: 'source_changed' })
  assert.equal(catalogsAfterAdmission, 2, 'the mutation overlaps the final remote observation')
})
