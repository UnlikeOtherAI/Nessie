import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createBooksFixture, booksDbAvailable } from './finance-books-fixture.js'
import { createFinanceHumanAuthority } from './finance-authority.fixture.js'
import { retireArchivedTeamAccess } from '../src/services/team-archive.js'
import { getFinanceRecordsReadCapability } from '../src/services/finance-records/service.js'

const dbTest = booksDbAvailable ? test : test.skip
dbTest('real configuration needs explicit declaration and retains one generation across lost-response retries', async t => {
  const f = await createBooksFixture(); t.after(f.close)
  const before = await f.service.read(f.state.actor, f.connection.id)
  assert.equal(before.books.name, 'Provider books', 'provider label, never mutable stored label')
  assert.equal(before.binding, null); assert.equal(before.financialReadEnabled, false)
  const input = await f.declaration()
  for (const forged of [{ ...input, exclusiveSalesOwnership: false }, { ...input, nativeBooksId: randomUUID() },
    { ...input, connectionId: randomUUID() }, { ...input, actorId: randomUUID() }])
    await assert.rejects(f.service.configure(f.state.actor, f.connection.id, forged as typeof input))
  const accepted = await f.service.configure(f.state.actor, f.connection.id, input)
  assert.equal(accepted.replayed, false)
  assert.equal((await f.service.resolve(f.state.actor, f.connection.id, accepted.binding.generationId))
    .binding?.generationId, accepted.binding.generationId)
  const retry = await f.service.configure(f.state.actor, f.connection.id, input)
  assert.equal(retry.replayed, true); assert.deepEqual(retry.binding, accepted.binding)
  assert.equal(await f.prisma.financeBooksBinding.count({ where: { connectionId: f.connection.id } }), 1)
  const row = await f.prisma.financeBooksBinding.findUniqueOrThrow({ where: { id: accepted.binding.generationId } })
  assert.equal(row.actorId, f.user.id); assert.equal(row.actorSubject, f.user.uoaSub)
  assert.equal(row.declarationVersion, 1); assert.equal(row.nativeBooksId, f.state.nativeBooksId)
  assert.equal(row.connectionVersion, (await f.prisma.mcpServerInstance.findUniqueOrThrow({
    where: { id: f.connection.id } })).financeBooksVersion)
  assert.equal(getFinanceRecordsReadCapability().status, 'unavailable')
  assert.equal(JSON.stringify(accepted).includes('synthetic-xero-token'), false)
  const retired = await f.service.retire(f.state.actor, f.connection.id,
    { contractVersion: 1, generationId: accepted.binding.generationId })
  assert.ok(retired.binding.retiredAt)
  assert.equal((await f.service.retire(f.state.actor, f.connection.id,
    { contractVersion: 1, generationId: accepted.binding.generationId })).replayed, true)
  assert.ok((await f.service.configure(f.state.actor, f.connection.id, input)).binding.retiredAt,
    'replaying an old accepted declaration never revives it')
  const replacement = await f.service.configure(f.state.actor, f.connection.id, await f.declaration())
  assert.notEqual(replacement.binding.generationId, accepted.binding.generationId)
  await assert.rejects(f.service.resolve(f.state.actor, f.connection.id, accepted.binding.generationId),
    { code: 'FINANCE_BOOKS_BINDING_CHANGED' })
  assert.ok((await f.prisma.financeBooksBinding.findUniqueOrThrow({ where: {
    id: accepted.binding.generationId } })).retiredAt)
})

dbTest('two local organisations cannot claim the same provider books; ownership metadata never leaks', async t => {
  const f = await createBooksFixture(); const other = await createBooksFixture(f.state.nativeBooksId)
  t.after(f.close); t.after(other.close)
  await f.service.configure(f.state.actor, f.connection.id, await f.declaration())
  await assert.rejects(other.service.configure(other.state.actor, other.connection.id, await other.declaration()),
    { code: 'FINANCE_BOOKS_BOOKS_CLAIMED' })
  assert.equal(await other.prisma.financeBooksBinding.count({ where: { organizationId: other.org.id } }), 0)
  await assert.rejects(other.service.read(other.state.actor, f.connection.id), { code: 'FINANCE_BOOKS_CONNECTION_MISSING' })
})

dbTest('selected-team change, foreign and private connections do not borrow Finance or Apps authority', async t => {
  const f = await createBooksFixture(); t.after(f.close)
  const original = { ...f.state.actor, tenant: { ...f.state.actor.tenant, teamId: f.sibling.id },
    actionContext: { ...f.state.actor.actionContext, uoaIdentity: {
      ...f.state.actor.actionContext.uoaIdentity!, teamId: f.sibling.externalTeamId! } } }
  const siblingHuman = await createFinanceHumanAuthority(f.prisma, original, [f.sibling.externalTeamId!])
  t.after(siblingHuman.close)
  const siblingActor = await siblingHuman.admit()
  await assert.rejects(f.service.read(siblingActor, f.connection.id), { code: 'FINANCE_BOOKS_POLICY_VIEW_DENIED' })
  await f.prisma.policyRule.createMany({ data: f.grants.map(grant => ({ organizationId: f.org.id,
    scope: 'team' as const, scopeId: f.sibling.id, resourceType: 'finance_books' as const,
    action: grant.action, effect: 'allow' as const, createdBy: f.user.id, priority: 100 })) })
  const rules = await f.prisma.policyRule.findMany({ where: { organizationId: f.org.id, scopeId: f.sibling.id } })
  for (const rule of rules) await f.prisma.policyBinding.create({ data: {
    policyRuleId: rule.id, actorType: 'user', actorId: f.user.id } })
  await assert.rejects(f.service.read(siblingActor, f.connection.id), { code: 'FINANCE_BOOKS_CONNECTION_MISSING' })
  await f.service.configure(f.state.actor, f.connection.id, await f.declaration())
  const siblingConnection = await f.prisma.mcpServerInstance.create({ data: { organizationId: f.org.id,
    catalogEntryId: f.catalog.id, installedBy: f.user.id, scopeType: 'team', scopeId: f.sibling.id,
    lifecycleState: 'active', transportConfig: { tenant: { id: f.state.nativeBooksId, name: 'Stored name' } } } })
  await f.prisma.mcpServerCredentialOverride.create({ data: { instanceId: siblingConnection.id,
    principalType: 'user', principalId: f.user.id, credentialRef: f.credentialRef } })
  const review = await f.service.prepare(siblingActor, siblingConnection.id)
  await assert.rejects(f.service.configure(siblingActor, siblingConnection.id, { contractVersion: 1,
    preparationId: review.preparationId, key: randomUUID(), expectedGenerationId: null,
    exclusiveSalesOwnership: true }),
  { code: 'FINANCE_BOOKS_BOOKS_CLAIMED' })
  const privateOwner = await f.prisma.user.create({ data: { uoaSub: 'private-books-' + randomUUID() } })
  await f.prisma.mcpServerInstance.update({ where: { id: f.connection.id },
    data: { scopeType: 'user', scopeId: privateOwner.id } })
  f.human.state.role = 'owner'
  await assert.rejects(f.service.read(f.state.actor, f.connection.id), { code: 'FINANCE_BOOKS_CONNECTION_MISSING' })
})

dbTest('View, Admin, pilot and current original human are independent of owner/creator claims', async t => {
  const f = await createBooksFixture(); t.after(f.close)
  const admin = f.grants.find(g => g.action === 'admin')!
  await f.prisma.policyRule.delete({ where: { id: admin.id } })
  assert.equal((await f.service.read(f.state.actor, f.connection.id)).canAdmin, false)
  await assert.rejects(f.prepare(), { code: 'FINANCE_BOOKS_POLICY_ADMIN_DENIED' })
  await f.prisma.policyRule.delete({ where: { id: f.grants.find(g => g.action === 'view')!.id } })
  f.human.state.role = 'owner'
  await assert.rejects(f.service.read(f.state.actor, f.connection.id), { code: 'FINANCE_BOOKS_POLICY_VIEW_DENIED' })
  for (const forged of [JSON.parse(JSON.stringify(f.state.actor)), { ...f.state.actor,
    tenant: { ...f.state.actor.tenant, teamId: f.sibling.id } }, { ...f.state.actor, actor: {
      ...f.state.actor.actor, actorId: randomUUID(), roles: ['owner'] } }])
    await assert.rejects(f.service.read(forged, f.connection.id))
  await f.prisma.user.update({ where: { id: f.user.id }, data: { superAdmin: false } })
  await assert.rejects(f.service.read(f.state.actor, f.connection.id), { code: 'FINANCE_BOOKS_AUTHORITY_PILOT_DENIED' })
})

for (const change of ['tenant-aba', 'reconnect', 'reset', 'delete'] as const)
  dbTest(change + ' permanently fences old generations and preparation; same-source refresh does not', async t => {
    const f = await createBooksFixture(); t.after(f.close)
    const input = await f.declaration()
    const accepted = await f.service.configure(f.state.actor, f.connection.id, input)
    const row = await f.prisma.mcpServerInstance.findUniqueOrThrow({ where: { id: f.connection.id } })
    await f.prisma.mcpOAuthSecret.update({ where: { ref: f.credentialRef }, data: { updatedAt: new Date() } })
    await f.prisma.mcpServerInstance.update({ where: { id: f.connection.id }, data: {
      healthLastCheckedAt: new Date() } })
    assert.equal((await f.prisma.mcpServerInstance.findUniqueOrThrow({ where: { id: row.id } })).financeBooksVersion,
      row.financeBooksVersion)
    assert.equal((await f.service.read(f.state.actor, row.id)).binding?.generationId, accepted.binding.generationId)
    if (change === 'tenant-aba') {
      for (const id of [randomUUID(), f.state.nativeBooksId]) await f.prisma.mcpServerInstance.update({
        where: { id: row.id }, data: { transportConfig: { tenant: { id, name: 'Changed' } } } })
    } else if (change === 'reconnect') {
      const next = await f.store.put({ accessToken: 'synthetic-xero-token' })
      await f.prisma.mcpServerCredentialOverride.update({ where: { instanceId_principalType_principalId: {
        instanceId: row.id, principalType: 'user', principalId: f.user.id } }, data: { credentialRef: next } })
    } else if (change === 'reset') {
      for (const lifecycleState of ['pending_setup', 'active'] as const) await f.prisma.mcpServerInstance.update({
        where: { id: row.id }, data: { lifecycleState } })
    } else await f.prisma.mcpServerInstance.delete({ where: { id: row.id } })
    assert.ok((await f.prisma.financeBooksBinding.findUniqueOrThrow({ where: {
      id: accepted.binding.generationId } })).retiredAt)
    assert.equal(await f.prisma.financeBooksBinding.count({ where: { connectionId: row.id } }), 1)
    if (change !== 'delete') {
      assert.equal((await f.service.read(f.state.actor, row.id)).binding?.retiredAt !== null, true)
      await assert.rejects(f.service.configure(f.state.actor, row.id, { ...input, key: randomUUID() }),
        { code: 'FINANCE_BOOKS_BINDING_CHANGED' })
    } else await assert.rejects(f.service.read(f.state.actor, row.id), { code: 'FINANCE_BOOKS_CONNECTION_MISSING' })
  })

dbTest('provider reauthorisation retires; provider refusal/missing identity remains distinct from an empty ledger', async t => {
  const f = await createBooksFixture(); t.after(f.close)
  const accepted = await f.service.configure(f.state.actor, f.connection.id, await f.declaration())
  f.state.updatedDateUtc = '2026-11-08T01:00:00Z'
  assert.ok((await f.service.read(f.state.actor, f.connection.id)).binding?.retiredAt)
  assert.ok((await f.prisma.financeBooksBinding.findUniqueOrThrow({ where: {
    id: accepted.binding.generationId } })).retiredAt)
  for (const [status, code] of [[401, 'CREDENTIAL_REJECTED'], [403, 'PROVIDER_DENIED'], [429, 'PROVIDER_UNAVAILABLE'],
    [503, 'PROVIDER_UNAVAILABLE']] as const) {
    f.state.providerStatus = status
    await assert.rejects(f.service.read(f.state.actor, f.connection.id), { code: 'FINANCE_BOOKS_' + code })
  }
  f.state.providerStatus = 200; f.state.omitIdentity = true
  await assert.rejects(f.prepare(), { code: 'FINANCE_BOOKS_SOURCE_UNPROVEN' })
  f.state.omitIdentity = false; f.state.nativeBooksId = randomUUID()
  await assert.rejects(f.prepare(), { code: 'FINANCE_BOOKS_BOOKS_NOT_AUTHORIZED' })
})

dbTest('late protected provider errors recheck the original authority before disclosure', async t => {
  const f = await createBooksFixture(); t.after(f.close)
  f.state.providerStatus = 403
  f.hooks.beforeResponse = async () => { await retireArchivedTeamAccess(f.prisma, {
    externalOrgId: f.org.externalOrgId!, externalTeamId: f.team.externalTeamId! }) }
  await assert.rejects(f.prepare(), { code: 'FINANCE_BOOKS_AUTHORITY_DENIED' })
  assert.equal(await f.prisma.financeBooksPreparation.count({ where: { organizationId: f.org.id } }), 0)
})

dbTest('authenticated routes require JSON/origin and reject forged books, arbitrary fields and query scope', async t => {
  const f = await createBooksFixture(); t.after(f.close)
  const base = '/api/finance/books/connections/' + f.connection.id
  assert.equal((await f.app.inject({ method: 'POST', url: base + '/prepare', payload: {} })).statusCode, 403)
  const headers = { origin: 'https://app.example.test' }
  assert.equal((await f.app.inject({ method: 'POST', url: base + '/prepare?teamId=' + f.sibling.id,
    headers, payload: {} })).statusCode, 400)
  assert.equal((await f.app.inject({ method: 'POST', url: base + '/prepare', headers,
    payload: { nativeBooksId: f.state.nativeBooksId } })).statusCode, 400)
  const response = await f.app.inject({ method: 'POST', url: base + '/prepare', headers, payload: {} })
  assert.equal(response.statusCode, 200); assert.equal(response.headers['cache-control'], 'private, no-store')
  const input = { ...(await f.declaration()), exclusiveSalesOwnership: false }
  assert.equal((await f.app.inject({ method: 'PUT', url: base, headers, payload: input })).statusCode, 400)
})

dbTest('personal Apps custody and inactive connection states remain separate from Finance grants', async t => {
  const f = await createBooksFixture(); t.after(f.close)
  await f.prisma.mcpServerInstance.update({ where: { id: f.connection.id }, data: { lifecycleState: 'paused' } })
  await assert.rejects(f.prepare(), { code: 'FINANCE_BOOKS_CONNECTION_INACTIVE' })
  await f.prisma.mcpServerInstance.update({ where: { id: f.connection.id }, data: { lifecycleState: 'active' } })
  await f.prisma.mcpServerCredentialOverride.deleteMany({ where: { instanceId: f.connection.id } })
  await assert.rejects(f.prepare(), { code: 'FINANCE_BOOKS_CREDENTIAL_MISSING' })
  assert.equal(f.transport.requests.length, 0, 'no provider call borrows an inaccessible credential')
})

dbTest('preparation expires durably; keys and stale generations cannot substitute a new declaration', async t => {
  const f = await createBooksFixture(); t.after(f.close)
  const input = await f.declaration()
  const accepted = await f.service.configure(f.state.actor, f.connection.id, input)
  await assert.rejects(f.service.configure(f.state.actor, f.connection.id,
    { ...input, expectedGenerationId: accepted.binding.generationId }), { code: 'FINANCE_BOOKS_KEY_CONFLICT' })
  const current = await f.prepare()
  const row = await f.prisma.financeBooksPreparation.findUniqueOrThrow({ where: { id: current.preparationId } })
  // Synthetic expired evidence is inserted as a new retained row, never edited or used as live authority.
  const expired = await f.prisma.financeBooksPreparation.create({ data: { ...row, id: randomUUID(),
    createdAt: new Date(Date.now() - 180_000), expiresAt: new Date(Date.now() - 60_000) } })
  await assert.rejects(f.service.configure(f.state.actor, f.connection.id, {
    ...input, key: randomUUID(), preparationId: expired.id, expectedGenerationId: accepted.binding.generationId }),
  { code: 'FINANCE_BOOKS_PREPARATION_EXPIRED' })
})
