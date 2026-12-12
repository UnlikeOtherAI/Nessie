import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma, type PrismaClient } from '@prisma/client'
import { createFinanceClientFixture, financeNamespaceDbAvailable, FINANCE_TEST_ENDPOINT } from
  './finance-clients-fixture.js'
import { FINANCE_CLIENT_NAMESPACE_KEY } from '../src/services/finance-clients/namespace.js'
import { retireArchivedTeamAccess } from '../src/services/team-archive.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
const gate = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}
const settle = <T>(promise: Promise<T>) => promise.then(value => ({ ok: true as const, value }),
  (error: unknown) => ({ ok: false as const, error }))
const withdraw = (f: Awaited<ReturnType<typeof createFinanceClientFixture>>) => retireArchivedTeamAccess(f.prisma,
  { externalOrgId: f.org.externalOrgId!, externalTeamId: f.team.externalTeamId! })
const hold = async (prisma: PrismaClient, key: string, row = false) => {
  const entering = gate(), resume = gate()
  let pid = 0
  const holder = settle(prisma.$transaction(async tx => {
    if (row) await tx.$queryRaw(Prisma.sql`SELECT key FROM installation_settings
      WHERE key = ${FINANCE_CLIENT_NAMESPACE_KEY} FOR UPDATE`)
    else await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`)
    const [backend] = await tx.$queryRaw<Array<{ pid: number }>>(Prisma.sql`SELECT pg_backend_pid() AS pid`)
    pid = backend!.pid; entering.release(); await resume.promise
  }, { timeout: 15000 }))
  await entering.promise
  const overlap = async () => {
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      const rows = await prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`SELECT count(*) FROM pg_stat_activity
        WHERE ${pid}::integer = ANY(pg_blocking_pids(pid)) AND wait_event_type = 'Lock'`)
      if (Number(rows[0]?.count) > 0) return
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.fail('operation must overlap the real owning lock before original authority changes')
  }
  return { overlap, release: async () => { resume.release(); const result = await holder
    if (!result.ok) throw result.error } }
}

for (const effect of ['auto-link', 'binding'] as const) for (const failure of ['withdrawal', 'expiry'] as const) {
  dbTest('held ' + effect + ' consumes the same original after ' + failure, { timeout: 20000 }, async t => {
    const f = await createFinanceClientFixture(); t.after(f.close)
    if (effect === 'binding') {
      const capability = await f.service.capabilities(f.state.actor)
      assert.equal(capability.state, 'ready')
      if (capability.state !== 'ready') return
      await f.prisma.financeClientBinding.update({ where: { id: capability.binding.authorityBindingId },
        data: { retiredAt: new Date() } })
    } else await f.prisma.commsCrmAuthority.delete({ where: { id: f.authority.id } })
    const blocked = await hold(f.prisma, 'comms-crm:' + f.org.id + ':' + f.team.id)
    const pending = f.service.capabilities(f.state.actor)
    let requests = 0
    try {
      await blocked.overlap()
      requests = f.human.state.signedRequests
      if (failure === 'withdrawal') await withdraw(f)
      else f.human.state.now = Date.now() + 120000
    } finally { await blocked.release() }
    const result = await pending
    assert.deepEqual(result, failure === 'withdrawal'
      ? { state: 'denied', code: 'FINANCE_CLIENT_AUTHORITY_DENIED' }
      : { state: 'unavailable', code: 'FINANCE_CLIENT_AUTHORITY_UNAVAILABLE' })
    assert.equal(f.human.state.signedRequests, requests,
      'receipt consumption never refreshes HTTP inside locks')
    assert.equal(await f.prisma.financeClientBinding.count({ where: {
      organizationId: f.org.id, teamId: f.team.id, retiredAt: null } }), 0)
    if (effect === 'auto-link') assert.equal(await f.prisma.commsCrmAuthority.count({
      where: { organizationId: f.org.id, teamId: f.team.id } }), 0)
  })
}

dbTest('held namespace CAS refuses archive withdrawal before mutation or protected namespace errors',
  { timeout: 20000 }, async t => {
    const f = await createFinanceClientFixture(); t.after(f.close)
    const capability = await f.service.capabilities(f.state.actor)
    assert.equal(capability.state, 'ready')
    if (capability.state !== 'ready') return
    const before = await f.prisma.installationSetting.findUniqueOrThrow({
      where: { key: FINANCE_CLIENT_NAMESPACE_KEY } })
    const blocked = await hold(f.prisma, '', true)
    const pending = settle(f.service.transitionNamespace(f.state.actor, {
      expectedNamespaceId: capability.binding.namespaceId, endpoint: 'https://replacement.example/mcp' }))
    try { await blocked.overlap(); await withdraw(f) } finally { await blocked.release() }
    const result = await pending
    assert.equal(result.ok, false)
    if (result.ok) return
    assert.equal((result.error as { code: string }).code, 'FINANCE_CLIENT_AUTHORITY_DENIED')
    assert.equal((result.error as { namespaceId?: string }).namespaceId, undefined)
    assert.deepEqual(await f.prisma.installationSetting.findUniqueOrThrow({
      where: { key: FINANCE_CLIENT_NAMESPACE_KEY } }), before)
    assert.equal((await f.prisma.financeClientBinding.findUniqueOrThrow({
      where: { id: capability.binding.authorityBindingId } })).retiredAt, null)
    await assert.rejects(f.service.transitionNamespace(f.state.actor, { expectedNamespaceId: before.key,
      endpoint: FINANCE_TEST_ENDPOINT }), { code: 'FINANCE_CLIENT_AUTHORITY_DENIED' })
  })

for (const operation of ['capabilities', 'search', 'resolve', 'hidden', 'missing'] as const) {
  dbTest('late ' + operation + ' response cannot deliver after original custody withdrawal',
    { timeout: 20000 }, async t => {
      const f = await createFinanceClientFixture(); t.after(f.close)
      const capability = await f.service.capabilities(f.state.actor)
      assert.equal(capability.state, 'ready')
      if (capability.state !== 'ready') return
      const reference = { organizationId: f.org.id, teamId: f.team.id, provider: 'deepcrm' as const,
        authorityBindingId: capability.binding.authorityBindingId, nativeObjectId: f.state.companyObjectId,
        nativeRecordId: operation === 'hidden' || operation === 'missing' ? operation : 'record-1' }
      const entering = gate(), resume = gate()
      const tool = operation === 'capabilities' ? 'crm_schema_get'
        : operation === 'search' ? 'crm_records_query' : 'crm_record_get'
      let once = true
      f.hooks.beforeProviderCall = async name => {
        if (once && name === tool) { once = false; entering.release(); await resume.promise }
      }
      const url = operation === 'capabilities' ? '/api/v1/finance/clients/capabilities'
        : operation === 'search' ? '/api/v1/finance/clients?role=business&authorityBindingId=' + reference.authorityBindingId
          : '/api/v1/finance/clients/resolve?' + new URLSearchParams(reference).toString()
      const pending = f.app.inject({ url })
      await entering.promise
      try { await withdraw(f) } finally { resume.release() }
      const response = await pending
      if (operation === 'capabilities') {
        assert.equal(response.statusCode, 200)
        assert.deepEqual(response.json().data, { state: 'denied', code: 'FINANCE_CLIENT_AUTHORITY_DENIED' })
      } else {
        assert.equal(response.statusCode, 403)
        assert.equal(response.json().error.code, 'FINANCE_CLIENT_AUTHORITY_DENIED')
        assert.deepEqual(response.json().error.details, { state: 'denied' })
      }
      for (const marker of ['Harbour Studio', 'private@example.test', reference.nativeRecordId,
        capability.binding.namespaceId]) assert.equal(response.body.includes(marker), false)
    })
}

dbTest('a read that outlives its absolute receipt deadline refuses without renewing the original mid-flight',
  { timeout: 20000 }, async t => {
    const f = await createFinanceClientFixture(); t.after(f.close)
    const capability = await f.service.capabilities(f.state.actor)
    assert.equal(capability.state, 'ready')
    if (capability.state !== 'ready') return
    f.hooks.beforeProviderCall = async tool => { if (tool === 'crm_records_query') f.human.state.now = Date.now() + 120000 }
    await assert.rejects(f.service.search(f.state.actor, { role: 'business', limit: 25,
      authorityBindingId: capability.binding.authorityBindingId }), { code: 'FINANCE_CLIENT_AUTHORITY_UNAVAILABLE' })
    f.human.state.now = null; f.hooks.beforeProviderCall = null
    assert.equal((await f.service.capabilities(f.state.actor)).state, 'ready', 'new attempt prepares before locks')
  })

for (const failure of ['withdrawal', 'expiry'] as const) {
  dbTest('create admission consumes the original after its held binding lock and ' + failure,
    { timeout: 20000 }, async t => {
      const f = await createFinanceClientFixture(); t.after(f.close)
      const capability = await f.service.capabilities(f.state.actor)
      assert.equal(capability.state, 'ready')
      if (capability.state !== 'ready') return
      const blocked = await hold(f.prisma, 'comms-crm:' + f.org.id + ':' + f.team.id)
      const before = f.calls.length
      const pending = settle(f.service.createAdmission(f.state.actor, { role: 'business',
        authorityBindingId: capability.binding.authorityBindingId, nativeObjectId: f.state.companyObjectId }))
      let requests = 0
      try {
        await blocked.overlap(); requests = f.human.state.signedRequests
        if (failure === 'withdrawal') await withdraw(f)
        else f.human.state.now = Date.now() + 120000
      } finally { await blocked.release() }
      const result = await pending
      assert.equal(result.ok, false)
      if (result.ok) return
      assert.equal((result.error as { code: string }).code, failure === 'withdrawal'
        ? 'FINANCE_CLIENT_AUTHORITY_DENIED' : 'FINANCE_CLIENT_AUTHORITY_UNAVAILABLE')
      assert.equal(f.human.state.signedRequests, requests, 'no refresh inside the owning lock')
      assert.equal(f.calls.length, before, 'no native admission after failed original consumption')
    })
}
