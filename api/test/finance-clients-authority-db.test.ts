import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { requireFinanceHumanAccess } from '../src/services/finance-authority.js'
import { FinanceClientError, financeClientAuthorityFailure } from '../src/services/finance-clients/errors.js'
import { createFinanceClientFixture, financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { FINANCE_CLIENT_NAMESPACE_KEY } from '../src/services/finance-clients/namespace.js'
import { admitLocalFinanceHuman, createFinanceHumanAuthority } from './finance-authority.fixture.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
const queryFor = (id = randomUUID()) => ({ role: 'business' as const, authorityBindingId: id, limit: 25 })
const referenceFor = (f: Awaited<ReturnType<typeof createFinanceClientFixture>>, id = randomUUID()) => ({
  organizationId: f.org.id, teamId: f.team.id, provider: 'deepcrm' as const, authorityBindingId: id,
  nativeObjectId: f.state.companyObjectId, nativeRecordId: 'record-1' })

dbTest('cold public claims, JSON and schema loss cannot read or establish Finance metadata', async t => {
  const f = await createFinanceClientFixture(); t.after(f.close)
  const before = f.calls.length
  const namespace = await f.prisma.installationSetting.findUnique({ where: { key: FINANCE_CLIENT_NAMESPACE_KEY } })
  for (const actor of [JSON.parse(JSON.stringify(f.state.actor)), AuthorizedActionContextSchema.parse(f.state.actor)]) {
    assert.deepEqual(await f.service.capabilities(actor), { state: 'denied', code: 'FINANCE_CLIENT_AUTHORITY_DENIED' })
    await assert.rejects(f.service.search(actor, queryFor()), { code: 'FINANCE_CLIENT_AUTHORITY_DENIED' })
    await assert.rejects(f.service.resolve(actor, referenceFor(f)), { code: 'FINANCE_CLIENT_AUTHORITY_DENIED' })
    await assert.rejects(f.service.transitionNamespace(actor, { endpoint: 'https://other.example/mcp',
      expectedNamespaceId: randomUUID() }), { code: 'FINANCE_CLIENT_AUTHORITY_DENIED' })
  }
  assert.equal(f.calls.length, before)
  assert.equal(await f.prisma.financeClientBinding.count({ where: { organizationId: f.org.id } }), 0)
  assert.deepEqual(await f.prisma.installationSetting.findUnique({
    where: { key: FINANCE_CLIENT_NAMESPACE_KEY } }), namespace)
})

dbTest('trusted spreads retain the original; changed principal, selected team or proof cannot borrow it', async t => {
  const f = await createFinanceClientFixture(); t.after(f.close)
  const source = f.state.actor
  const capability = await f.service.capabilities({ ...source, actor: { ...source.actor, roles: ['owner'] },
    actionContext: { ...source.actionContext, uoaTeamRoles: {} } })
  assert.equal(capability.state, 'ready')
  if (capability.state !== 'ready') return
  const reference = referenceFor(f, capability.binding.authorityBindingId)
  const identity = source.actionContext.uoaIdentity!
  const variants = [
    { ...source, actor: { ...source.actor, actorId: randomUUID() } },
    { ...source, tenant: { ...source.tenant, teamId: f.sibling.id } },
    { ...source, actionContext: { ...source.actionContext, teamId: f.sibling.id } },
    { ...source, actionContext: { ...source.actionContext, effectiveUserId: randomUUID() } },
    ...[{ subject: 'another-person' }, { teamId: f.sibling.externalTeamId! }, { tokenVersion: 2 },
      { assuranceCredentialId: randomUUID() }].map(change => ({ ...source,
      actionContext: { ...source.actionContext, uoaIdentity: { ...identity, ...change } } })),
  ]
  const before = f.calls.length
  for (const actor of variants) {
    const capability = await f.service.capabilities(actor)
    assert.notEqual(capability.state, 'ready')
    await assert.rejects(f.service.resolve(actor, reference), { code: 'FINANCE_CLIENT_AUTHORITY_DENIED' })
  }
  const agent = { ...source, actor: { ...source.actor, actorType: 'agent' as const },
    actionContext: { ...source.actionContext, effectiveUserId: source.actor.actorId } }
  await assert.rejects(f.service.resolve(agent, reference), { code: 'FINANCE_CLIENT_SCOPE_NOT_FOUND' })
  assert.equal(f.calls.length, before, 'an agent never becomes its sponsor through a copied human carrier')
})

dbTest('consumed roles and selected-team membership replace copied roles without a UOA member mirror', async t => {
  const f = await createFinanceClientFixture(); t.after(f.close)
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
  const copied = { ...f.state.actor, actor: { ...f.state.actor.actor, roles: ['owner'] },
    actionContext: { ...f.state.actor.actionContext, uoaTeamRoles: { [f.sibling.externalTeamId!]: 'owner' } } }
  const canonical = await requireFinanceHumanAccess(f.prisma, copied, financeClientAuthorityFailure)
  assert.deepEqual(canonical.actor.roles, ['member'])
  assert.deepEqual(canonical.actionContext.uoaTeamRoles, f.human.state.teamRoles)
  f.human.state.role = 'admin'
  f.state.actor = await f.human.admit()
  assert.deepEqual((await requireFinanceHumanAccess(f.prisma, f.state.actor,
    financeClientAuthorityFailure)).actor.roles, ['admin'])
  f.human.state.teamIds = [f.sibling.externalTeamId!]
  const before = f.calls.length
  assert.deepEqual(await f.service.capabilities(copied), { state: 'denied', code: 'FINANCE_CLIENT_AUTHORITY_DENIED' })
  assert.equal(f.calls.length, before, 'organisation standing and sibling membership cannot admit this team')
})

dbTest('a changed stable principal cannot retain the original subject admission', async t => {
  const f = await createFinanceClientFixture(); t.after(f.close)
  const before = f.calls.length
  await f.prisma.user.update({ where: { id: f.state.actor.actor.actorId }, data: { uoaSub: 'changed-' + randomUUID() } })
  assert.deepEqual(await f.service.capabilities(f.state.actor), { state: 'denied', code: 'FINANCE_CLIENT_AUTHORITY_DENIED' })
  assert.equal(f.calls.length, before)
})

dbTest('source failure, authority outage and explicit original refusal remain distinct', async t => {
  const f = await createFinanceClientFixture(); t.after(f.close)
  f.state.mode = 'unavailable'
  assert.deepEqual(await f.service.capabilities(f.state.actor), { state: 'unavailable', code: 'FINANCE_CLIENT_UNAVAILABLE' })
  f.state.mode = 'ready'; f.human.state.unavailable = true
  const before = f.calls.length
  assert.deepEqual(await f.service.capabilities(f.state.actor),
    { state: 'unavailable', code: 'FINANCE_CLIENT_AUTHORITY_UNAVAILABLE' })
  assert.equal(f.calls.length, before)
  f.human.state.unavailable = false; f.human.state.active = false
  assert.deepEqual(await f.service.capabilities(f.state.actor), { state: 'denied', code: 'FINANCE_CLIENT_AUTHORITY_DENIED' })
  assert.equal(f.calls.length, before)
})

dbTest('public search and resolution normalize global denial at preparation, role read and final catalog', async t => {
  const f = await createFinanceClientFixture(); t.after(f.close)
  const capability = await f.service.capabilities(f.state.actor)
  assert.equal(capability.state, 'ready')
  if (capability.state !== 'ready') return
  const reference = referenceFor(f, capability.binding.authorityBindingId)
  for (const stage of ['prepare', 'role', 'finish'] as const) for (const method of ['search', 'resolve'] as const) {
    f.state.mode = stage === 'prepare' ? 'denied' : stage === 'role' ? 'schema-denied' : 'ready'
    let recordRead = false
    f.hooks.beforeProviderCall = stage !== 'finish' ? null : async tool => {
      if (tool === 'crm_records_query' || tool === 'crm_record_get') recordRead = true
      else if (recordRead && tool === 'crm_schema_get') f.state.mode = 'denied'
    }
    const attempt = method === 'search' ? f.service.search(f.state.actor,
      queryFor(capability.binding.authorityBindingId)) : f.service.resolve(f.state.actor, reference)
    await assert.rejects(attempt, (error: unknown) => {
      assert.ok(error instanceof FinanceClientError, method + '/' + stage + ' retains the public error class')
      assert.equal(error.status, 403); assert.equal(error.state, 'denied')
      assert.equal(error.code, 'FINANCE_CLIENT_DENIED'); return true
    })
  }
  f.state.mode = 'ready'; f.hooks.beforeProviderCall = null
  for (const nativeRecordId of ['hidden', 'missing']) await assert.rejects(f.service.resolve(f.state.actor,
    { ...reference, nativeRecordId }), { status: 404, state: 'not_found', code: 'FINANCE_CLIENT_NOT_FOUND' })
})

dbTest('expired, withdrawn or differently bound custody cannot use a later healthy login', async t => {
  const f = await createFinanceClientFixture(); t.after(f.close)
  const old = f.state.actor, identity = f.human.identity
  const later = await createFinanceHumanAuthority(f.prisma, old, [f.team.externalTeamId!])
  t.after(later.close)
  const healthy = await later.admit()
  for (const change of [{ revokedAt: new Date() }, { expiresAt: new Date(0) }, { subject: 'different-subject' },
    { teamId: f.sibling.externalTeamId! }, { tokenVersion: 9 }, { clientDomain: 'different.example' }]) {
    await f.prisma.uoaAssuranceCredential.update({ where: { id: identity.assuranceCredentialId }, data: change })
    assert.deepEqual(await f.service.capabilities(old), { state: 'denied', code: 'FINANCE_CLIENT_AUTHORITY_DENIED' })
    assert.equal((await f.service.capabilities(healthy)).state, 'ready', 'later proof authorizes only its own caller')
    await f.prisma.uoaAssuranceCredential.update({ where: { id: identity.assuranceCredentialId }, data: {
      revokedAt: null, expiresAt: new Date(Date.now() + 600_000), subject: identity.subject,
      teamId: identity.teamId, tokenVersion: identity.tokenVersion!, clientDomain: 'nessie.test' } })
  }
})

dbTest('ordinary unbound mode consumes live local organisation and team membership and reserves namespace changes for operators', async t => {
  const f = await createFinanceClientFixture()
  const user = await f.prisma.user.create({ data: { superAdmin: true } })
  const org = await f.prisma.organization.create({ data: {} })
  const project = await f.prisma.project.create({ data: { organizationId: org.id, name: 'Local Finance' } })
  const team = await f.prisma.team.create({ data: { projectId: project.id } })
  t.after(async () => { await f.prisma.organization.delete({ where: { id: org.id } });
    await f.prisma.user.delete({ where: { id: user.id } }); await f.close() })
  await f.prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
  await f.prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const source = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } })
  const actor = await admitLocalFinanceHuman(f.prisma, source)
  const current = await requireFinanceHumanAccess(f.prisma, actor, financeClientAuthorityFailure)
  assert.deepEqual(current.actor.roles, ['member']); assert.equal(current.actionContext.uoaTeamRoles, undefined)
  const capability = await f.service.capabilities(f.state.actor)
  assert.equal(capability.state, 'ready')
  if (capability.state !== 'ready') return
  const namespace = await f.service.transitionNamespace(actor, { endpoint: 'https://api.deepcrm.live/mcp',
    expectedNamespaceId: capability.binding.namespaceId })
  assert.ok(namespace.namespaceId)
  await f.prisma.user.update({ where: { id: user.id }, data: { superAdmin: false } })
  await requireFinanceHumanAccess(f.prisma, actor, financeClientAuthorityFailure)
  await assert.rejects(f.service.transitionNamespace(actor, { endpoint: 'https://api.deepcrm.live/mcp',
    expectedNamespaceId: namespace.namespaceId }), { code: 'FINANCE_CLIENT_OPERATOR_REQUIRED' })
  await f.prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: org.id, userId: user.id } }, data: { deactivatedAt: new Date() } })
  await assert.rejects(requireFinanceHumanAccess(f.prisma, actor, financeClientAuthorityFailure),
    { code: 'FINANCE_CLIENT_AUTHORITY_DENIED' })
  await f.prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: org.id, userId: user.id } }, data: { deactivatedAt: null } })
  await f.prisma.teamMember.delete({ where: { teamId_userId: { teamId: team.id, userId: user.id } } })
  await assert.rejects(requireFinanceHumanAccess(f.prisma, actor, financeClientAuthorityFailure),
    { code: 'FINANCE_CLIENT_SCOPE_NOT_FOUND' })
})
