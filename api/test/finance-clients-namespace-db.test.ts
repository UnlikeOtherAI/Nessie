import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { FinanceClientError } from '../src/services/finance-clients/errors.js'
import { FINANCE_CLIENT_NAMESPACE_KEY } from '../src/services/finance-clients/namespace.js'
import { createFinanceClientFixture, financeNamespaceDbAvailable, FINANCE_TEST_ENDPOINT } from
  './finance-clients-fixture.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
const settle = <T>(promise: Promise<T>) => promise.then(value => ({ ok: true as const, value }),
  (error: unknown) => ({ ok: false as const, error }))

dbTest('direct namespace row writers and operator transitions share row-before-advisory lock order', async t => {
  const f = await createFinanceClientFixture()
  t.after(f.close)
  const initial = await f.service.capabilities(f.state.actor)
  assert.equal(initial.state, 'ready')
  if (initial.state !== 'ready') return
  const replacement = randomUUID()
  let acquired!: (pid: number) => void
  let release!: () => void
  const rowLocked = new Promise<number>(resolve => { acquired = resolve })
  const proceed = new Promise<void>(resolve => { release = resolve })
  const direct = settle(f.prisma.$transaction(async tx => {
    await tx.$queryRaw(Prisma.sql`SELECT key FROM installation_settings
      WHERE key = ${FINANCE_CLIENT_NAMESPACE_KEY} FOR UPDATE`)
    const [backend] = await tx.$queryRaw<Array<{ pid: number }>>(Prisma.sql`SELECT pg_backend_pid() AS pid`)
    acquired(backend!.pid)
    await proceed
    await tx.installationSetting.update({ where: { key: FINANCE_CLIENT_NAMESPACE_KEY },
      data: { value: { namespaceId: replacement, endpoint: FINANCE_TEST_ENDPOINT } } })
  }, { timeout: 15000 }))
  const directPid = await rowLocked
  const operator = settle(f.service.transitionNamespace(f.state.actor, {
    expectedNamespaceId: initial.binding.namespaceId, endpoint: FINANCE_TEST_ENDPOINT,
  }))
  try {
    let blockedOnDirectRow = false
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      const rows = await f.prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
        SELECT count(*) FROM pg_stat_activity
        WHERE ${directPid}::integer = ANY(pg_blocking_pids(pid)) AND wait_event_type = 'Lock'`)
      if (Number(rows[0]?.count) > 0) { blockedOnDirectRow = true; break }
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.equal(blockedOnDirectRow, true, 'operator must overlap the direct row writer before release')
  } finally { release() }
  const directResult = await direct
  if (!directResult.ok) throw directResult.error
  const result = await operator
  assert.equal(result.ok, false, 'the direct writer won the namespace compare-and-swap')
  if (result.ok) return
  assert.ok(result.error instanceof FinanceClientError, 'a stale CAS, never a PostgreSQL deadlock')
  assert.equal(result.error.code, 'FINANCE_CLIENT_NAMESPACE_CHANGED')
  assert.equal(result.error.namespaceId, replacement)
  assert.ok((await f.prisma.financeClientBinding.findUniqueOrThrow({
    where: { id: initial.binding.authorityBindingId } })).retiredAt)
})

dbTest('retrying a lost namespace transition recovers current metadata while DeepCRM is unavailable', async t => {
  const f = await createFinanceClientFixture()
  t.after(f.close)
  const initial = await f.service.capabilities(f.state.actor)
  assert.equal(initial.state, 'ready')
  if (initial.state !== 'ready') return
  const payload = { expectedNamespaceId: initial.binding.namespaceId,
    endpoint: FINANCE_TEST_ENDPOINT, confirmed: true }
  const send = () => f.app.inject({ method: 'POST', url: '/api/v1/finance/clients/namespace-transition',
    headers: { origin: 'https://app.example.test' }, payload })
  const committed = await send()
  assert.equal(committed.statusCode, 200)
  const currentId = committed.json().data.namespaceId as string
  f.state.mode = 'unavailable'
  assert.equal((await f.service.capabilities(f.state.actor)).state, 'unavailable')
  const before = f.calls.length
  const replay = await send()
  assert.equal(replay.statusCode, 409)
  assert.equal(replay.json().error.details.namespaceId, currentId)
  assert.equal(f.calls.length, before, 'metadata recovery never requires a CRM source read')
  const row = await f.prisma.installationSetting.findUniqueOrThrow({ where: { key: FINANCE_CLIENT_NAMESPACE_KEY } })
  assert.equal((row.value as { namespaceId: string }).namespaceId, currentId, 'replay must not rotate twice')
})


dbTest('namespace shape applies to inserts and updates; history deletion cannot reopen an old binding ID', async t => {
  const f = await createFinanceClientFixture()
  t.after(f.close)
  const initial = await f.service.capabilities(f.state.actor)
  assert.equal(initial.state, 'ready')
  if (initial.state !== 'ready') return
  const badValues = [null, [], {}, { namespaceId: 'malformed', endpoint: FINANCE_TEST_ENDPOINT },
    { namespaceId: randomUUID(), endpoint: 42 },
    { namespaceId: randomUUID(), endpoint: 'invalid-url' },
    { namespaceId: randomUUID(), endpoint: FINANCE_TEST_ENDPOINT, copiedProfile: 'forbidden' }]
  for (const value of badValues) {
    await assert.rejects(f.prisma.$executeRaw(Prisma.sql`
      INSERT INTO installation_settings (key, value, updated_by_user_id, updated_at)
      VALUES (${FINANCE_CLIENT_NAMESPACE_KEY}, ${JSON.stringify(value)}::jsonb,
        ${f.state.actor.actor.actorId}::uuid, CURRENT_TIMESTAMP)`),
    (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.meta?.code === '23514')
    await assert.rejects(f.prisma.installationSetting.update({ where: { key: FINANCE_CLIENT_NAMESPACE_KEY },
      data: { value: value === null ? Prisma.JsonNull : value } }))
  }
  const id = initial.binding.authorityBindingId
  await f.prisma.financeClientBinding.update({ where: { id }, data: { retiredAt: new Date() } })
  await assert.rejects(f.prisma.financeClientBinding.delete({ where: { id } }))
  await assert.rejects(f.prisma.financeClientBinding.create({ data: { id,
    organizationId: f.org.id, teamId: f.team.id, authorityId: f.authority.id,
    endpointNamespaceId: randomUUID(), namespaceHash: 'replayed-old-binding' } }), { code: 'P2002' })
  assert.ok(await f.prisma.financeClientBinding.findUnique({ where: { id } }))
  await f.prisma.team.delete({ where: { id: f.team.id } })
  assert.equal(await f.prisma.financeClientBinding.findUnique({ where: { id } }), null,
    'an owning team lifecycle cascade remains supported')
})
