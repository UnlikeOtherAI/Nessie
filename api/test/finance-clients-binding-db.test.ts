import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { financeClientBindingFor } from '../src/services/finance-clients/binding.js'
import { FINANCE_CLIENT_NAMESPACE_KEY, transitionFinanceClientNamespace } from
  '../src/services/finance-clients/namespace.js'
import { createFinanceClientFixture, financeNamespaceDbAvailable, FINANCE_TEST_ENDPOINT } from
  './finance-clients-fixture.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
dbTest('authority A to B to A retires history without a Finance read; deletion cannot resurrect cold links', async t => {
  const f = await createFinanceClientFixture()
  t.after(f.close)
  const initial = await f.service.capabilities(f.state.actor)
  assert.equal(initial.state, 'ready')
  if (initial.state !== 'ready') return
  const id = initial.binding.authorityBindingId
  await f.prisma.commsCrmAuthority.update({ where: { id: f.authority.id }, data: {
    updatedAt: new Date(2030, 0, 1), displayNameAttribute: 'renamed-name', emailAttribute: 'new-email',
    profileModel: { version: 1, objects: {}, relations: {}, presentations: [] },
  } })
  assert.equal((await f.prisma.financeClientBinding.findUniqueOrThrow({ where: { id } })).retiredAt, null)
  await f.prisma.commsCrmAuthority.update({ where: { id: f.authority.id }, data: {
    externalTeamId: 'replacement-namespace',
  } })
  await f.prisma.commsCrmAuthority.update({ where: { id: f.authority.id }, data: {
    externalTeamId: f.team.externalTeamId, profileModel: Prisma.DbNull,
  } })
  assert.ok((await f.prisma.financeClientBinding.findUniqueOrThrow({ where: { id } })).retiredAt)
  const beforeCold = f.calls.length
  await assert.rejects(f.service.resolve(f.state.actor, { organizationId: f.org.id, teamId: f.team.id,
    provider: 'deepcrm', authorityBindingId: id, nativeObjectId: f.state.companyObjectId, nativeRecordId: 'record-1' }),
  { code: 'FINANCE_CLIENT_BINDING_CHANGED' })
  assert.equal(f.calls.length, beforeCold, 'a retired cold link never reaches native record lookup')
  const next = await f.service.capabilities(f.state.actor)
  assert.equal(next.state, 'ready')
  if (next.state !== 'ready') return
  assert.notEqual(next.binding.authorityBindingId, id)
  await f.prisma.commsCrmAuthority.delete({ where: { id: f.authority.id } })
  const history = await f.prisma.financeClientBinding.findMany({
    where: { organizationId: f.org.id, teamId: f.team.id } })
  assert.equal(history.length, 2)
  assert.ok(history.every(binding => binding.retiredAt !== null))
  const recreated = await f.service.capabilities(f.state.actor)
  assert.equal(recreated.state, 'ready')
  if (recreated.state === 'ready') {
    assert.notEqual(recreated.binding.authorityId, f.authority.id)
    assert.notEqual(recreated.binding.authorityBindingId, next.binding.authorityBindingId)
  }
  await assert.rejects(f.prisma.financeClientBinding.update({ where: { id }, data: { retiredAt: null } }))
  await assert.rejects(f.prisma.financeClientBinding.update({ where: { id }, data: { namespaceHash: 'rewritten' } }))
})

dbTest('persisted endpoint A to B to A transitions retire links without reads; mismatches cannot adopt configuration', async t => {
  const f = await createFinanceClientFixture()
  t.after(f.close)
  const initial = await f.service.capabilities(f.state.actor)
  assert.equal(initial.state, 'ready')
  if (initial.state !== 'ready') return
  const priorNamespace = initial.binding.namespaceId
  const body = (endpoint: string, expectedNamespaceId: string) => ({ endpoint, expectedNamespaceId, confirmed: true })
  const post = (payload: ReturnType<typeof body>, origin = 'https://app.example.test') => f.app.inject({
    method: 'POST', url: '/api/v1/finance/clients/namespace-transition', headers: { origin }, payload })
  const b = await post(body('https://replacement.deepcrm.example.test/mcp', priorNamespace))
  assert.equal(b.statusCode, 200)
  const bId = b.json().data.namespaceId as string
  assert.notEqual(bId, priorNamespace)
  const mismatch = await f.service.capabilities(f.state.actor)
  assert.equal(mismatch.state, 'binding_changed')
  if (mismatch.state !== 'ready') assert.equal(mismatch.code, 'FINANCE_CLIENT_NAMESPACE_TRANSITION_REQUIRED')
  const a = await post(body(FINANCE_TEST_ENDPOINT, bId))
  assert.equal(a.statusCode, 200)
  assert.notEqual(a.json().data.namespaceId, priorNamespace)
  assert.ok((await f.prisma.financeClientBinding.findUniqueOrThrow({
    where: { id: initial.binding.authorityBindingId } })).retiredAt)
  const current = await f.service.capabilities(f.state.actor)
  assert.equal(current.state, 'ready')
  if (current.state !== 'ready') return
  assert.notEqual(current.binding.authorityBindingId, initial.binding.authorityBindingId)
  const oldCold = { organizationId: f.org.id, teamId: f.team.id, provider: 'deepcrm' as const,
    authorityBindingId: initial.binding.authorityBindingId, nativeObjectId: f.state.companyObjectId,
    nativeRecordId: 'record-1' }
  await assert.rejects(f.service.resolve(f.state.actor, oldCold), { code: 'FINANCE_CLIENT_BINDING_CHANGED' })
  assert.equal((await post(body(FINANCE_TEST_ENDPOINT, bId))).statusCode, 409, 'stale operator CAS cannot rotate twice')
  await assert.rejects(f.prisma.installationSetting.delete({ where: { key: FINANCE_CLIENT_NAMESPACE_KEY } }))
  await assert.rejects(f.prisma.installationSetting.update({ where: { key: FINANCE_CLIENT_NAMESPACE_KEY },
    data: { value: { namespaceId: priorNamespace, endpoint: FINANCE_TEST_ENDPOINT } } }))
  // A deliberate provider reset at the same endpoint must also retire identity.
  await transitionFinanceClientNamespace(f.prisma, { endpoint: FINANCE_TEST_ENDPOINT,
    expectedNamespaceId: current.binding.namespaceId }, f.state.actor)
  await assert.rejects(f.service.resolve(f.state.actor, { ...oldCold,
    authorityBindingId: current.binding.authorityBindingId }), { code: 'FINANCE_CLIENT_BINDING_CHANGED' })
})

dbTest('two replicas overlap on the authority lock and create one active generation; SQL uniqueness is a backstop', async t => {
  const f = await createFinanceClientFixture()
  t.after(f.close)
  const capability = await f.service.capabilities(f.state.actor)
  assert.equal(capability.state, 'ready')
  if (capability.state !== 'ready') return
  await f.prisma.financeClientBinding.update({ where: { id: capability.binding.authorityBindingId },
    data: { retiredAt: new Date() } })
  const key = 'comms-crm:' + f.org.id + ':' + f.team.id
  let acquired!: () => void
  let release!: () => void
  const held = new Promise<void>(resolve => { acquired = resolve })
  const barrier = new Promise<void>(resolve => { release = resolve })
  const blocker = f.prisma.$transaction(async tx => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`)
    acquired()
    await barrier
  }, { timeout: 15000 })
  await held
  const first = financeClientBindingFor(f.prisma, f.authority, FINANCE_TEST_ENDPOINT, f.state.actor)
  const second = financeClientBindingFor(f.prisma, f.authority, FINANCE_TEST_ENDPOINT, f.state.actor)
  try {
    let overlapping = false
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      const rows = await f.prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
        SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
        AND classid = ((hashtextextended(${key}::text, 0) >> 32) & 4294967295)::oid
        AND objid = (hashtextextended(${key}::text, 0) & 4294967295)::oid AND objsubid = 1`)
      if (Number(rows[0]?.count) >= 2) { overlapping = true; break }
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.equal(overlapping, true, 'both replicas must be waiting on this test authority before release')
  } finally { release() }
  await blocker
  const results = await Promise.all([first, second])
  assert.equal(results[0]!.authorityBindingId, results[1]!.authorityBindingId)
  const rows = await f.prisma.financeClientBinding.findMany({ where: {
    organizationId: f.org.id, teamId: f.team.id, retiredAt: null } })
  assert.equal(rows.length, 1)
  const row = rows[0]!
  await assert.rejects(f.prisma.financeClientBinding.create({ data: {
    organizationId: row.organizationId, teamId: row.teamId, authorityId: row.authorityId,
    endpointNamespaceId: row.endpointNamespaceId, namespaceHash: row.namespaceHash,
  } }), { code: 'P2002' })
})
