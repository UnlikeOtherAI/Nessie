import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { Client } from 'pg'
import { createFinanceHumanAuthority } from './finance-authority.fixture.js'
import { createBooksFixture, booksDbAvailable } from './finance-books-fixture.js'
import { retireArchivedTeamAccess } from '../src/services/team-archive.js'

const dbTest = booksDbAvailable ? test : test.skip
const settle = <T>(promise: Promise<T>) => promise.then(value => ({ ok: true as const, value }),
  (error: unknown) => ({ ok: false as const, error }))
const connect = async (t: TestContext) => {
  const pg = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000 })
  await pg.connect()
  await pg.query("SET lock_timeout = '8s'")
  await pg.query("SET statement_timeout = '10s'")
  t.after(async () => { await pg.query('ROLLBACK'); await pg.end() })
  return pg
}
const waitEdges = async (observer: Client, blocker: number, count = 1) => {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const result = await observer.query<{ pid: number }>(
      "SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' " +
      'AND $1::integer = ANY(pg_blocking_pids(pid))', [blocker])
    if (result.rows.length >= count) {
      assert.equal(new Set(result.rows.map(row => row.pid)).size, result.rows.length)
      return result.rows.map(row => row.pid)
    }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('the real service must wait on the asserted PostgreSQL lock edge')
}
dbTest('independent two-org writers wait on the same global books lock and exactly one owns the books',
  { timeout: 30000 }, async t => {
    const first = await createBooksFixture(); const second = await createBooksFixture(first.state.nativeBooksId)
    t.after(first.close); t.after(second.close)
    const a = await first.declaration(); const b = await second.declaration()
    const holder = await connect(t); const observer = await connect(t)
    const blocker = (await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid as number
    await holder.query('BEGIN ISOLATION LEVEL READ COMMITTED')
    await holder.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
      ['finance-books:xero:' + first.state.nativeBooksId])
    const p = settle(first.service.configure(first.state.actor, first.connection.id, a))
    const q = settle(second.service.configure(second.state.actor, second.connection.id, b))
    try {
      const pids = await waitEdges(observer, blocker, 2)
      const locks = await observer.query<{ count: number }>(
        "SELECT count(*)::integer AS count FROM pg_locks WHERE pid = ANY($1::integer[]) " +
        "AND locktype = 'advisory' AND NOT granted", [pids])
      assert.equal(locks.rows[0]?.count, 2)
    } finally { await holder.query('COMMIT') }
    const results = await Promise.all([p, q])
    assert.equal(results.filter(row => row.ok).length, 1)
    const loser = results.find(row => !row.ok)!
    if (!loser.ok) assert.equal((loser.error as { code: string }).code, 'FINANCE_BOOKS_BOOKS_CLAIMED')
    assert.equal(await first.prisma.financeBooksBinding.count({ where: {
      provider: 'xero', nativeBooksId: first.state.nativeBooksId, retiredAt: null } }), 1)
  })

for (const action of ['prepare', 'configure', 'retire'] as const)
  for (const revoked of ['withdrawal', 'expiry'] as const)
    dbTest('held instance ' + action + ' consumes original after ' + revoked, { timeout: 30000 }, async t => {
      const f = await createBooksFixture(); t.after(f.close)
      const input = await f.declaration()
      const binding = action === 'retire' ? await f.service.configure(f.state.actor, f.connection.id, input) : null
      const holder = await connect(t); const observer = await connect(t)
      const blocker = (await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid as number
      await holder.query('BEGIN ISOLATION LEVEL READ COMMITTED')
      await holder.query('SELECT id FROM mcp_server_instances WHERE id = $1::uuid FOR UPDATE', [f.connection.id])
      const before = await f.prisma.financeBooksBinding.findMany({ where: { connectionId: f.connection.id } })
      const pending = settle(action === 'prepare' ? f.prepare() : action === 'configure'
        ? f.service.configure(f.state.actor, f.connection.id, input)
        : f.service.retire(f.state.actor, f.connection.id, { contractVersion: 1,
          generationId: binding!.binding.generationId }))
      let signed = 0
      try {
        await waitEdges(observer, blocker)
        signed = f.human.state.signedRequests
        if (revoked === 'withdrawal') await retireArchivedTeamAccess(f.prisma, {
          externalOrgId: f.org.externalOrgId!, externalTeamId: f.team.externalTeamId! })
        else f.human.state.now = Date.now() + 120_000
      } finally { await holder.query('COMMIT') }
      const outcome = await pending
      assert.equal(outcome.ok, false)
      if (!outcome.ok) assert.equal((outcome.error as { code: string }).code, revoked === 'withdrawal'
        ? 'FINANCE_BOOKS_AUTHORITY_DENIED' : 'FINANCE_BOOKS_AUTHORITY_UNAVAILABLE')
      assert.equal(f.human.state.signedRequests, signed, 'no original authority HTTP is prepared under locks')
      assert.deepEqual(await f.prisma.financeBooksBinding.findMany({ where: {
        connectionId: f.connection.id } }), before)
    })

dbTest('stale CAS, immutable evidence and row-first override/instance lock ordering are enforced by PostgreSQL',
  { timeout: 30000 }, async t => {
    const f = await createBooksFixture(); t.after(f.close)
    const first = await f.declaration(); const stale = await f.declaration()
    const accepted = await f.service.configure(f.state.actor, f.connection.id, first)
    await assert.rejects(f.service.configure(f.state.actor, f.connection.id, stale),
      { code: 'FINANCE_BOOKS_GENERATION_CONFLICT' })
    const pg = await connect(t)
    for (const sql of ['DELETE FROM finance_books_bindings WHERE id = $1::uuid',
      "UPDATE finance_books_bindings SET native_books_id = gen_random_uuid() WHERE id = $1::uuid"]) {
      await assert.rejects(pg.query(sql, [accepted.binding.generationId]))
    }
    await assert.rejects(pg.query('UPDATE finance_books_preparations SET expires_at = now() WHERE id = $1::uuid',
      [first.preparationId]))
    const holder = await connect(t)
    await holder.query('BEGIN')
    await holder.query('SELECT id FROM mcp_server_instances WHERE id = $1::uuid FOR UPDATE', [f.connection.id])
    const started = Date.now()
    try {
      await assert.rejects(pg.query("UPDATE mcp_server_credential_overrides SET credential_ref = 'secret_corruption' " +
        "WHERE instance_id = $1::uuid AND principal_type = 'user' AND principal_id = $2::uuid",
      [f.connection.id, f.user.id]), (error: unknown) => error instanceof Error
        && 'code' in error && error.code === '55P03')
      assert.ok(Date.now() - started < 3000, 'row-first writer must refuse NOWAIT before a deadlock')
      const catalogueStarted = Date.now()
      await assert.rejects(pg.query("UPDATE mcp_catalog_entries SET auth_config = '{\"synthetic\":true}'::jsonb " +
        'WHERE id = $1::uuid', [f.catalog.id]), (error: unknown) => error instanceof Error
        && 'code' in error && error.code === '55P03')
      assert.ok(Date.now() - catalogueStarted < 3000,
        'catalogue-first source change must refuse the instance held by canonical probe completion')
    } finally { await holder.query('ROLLBACK') }
    assert.equal((await f.prisma.financeBooksBinding.findUniqueOrThrow({ where: {
      id: accepted.binding.generationId } })).retiredAt, null)
  })

for (const failure of ['withdrawal', 'expiry', 'grant'] as const)
  dbTest('global books wait rechecks ' + failure + ' before declaration and retained conflict delivery',
    { timeout: 30000 }, async t => {
      const f = await createBooksFixture(); t.after(f.close)
      const input = await f.declaration()
      const holder = await connect(t); const observer = await connect(t)
      const blocker = (await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid as number
      await holder.query('BEGIN')
      await holder.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
        ['finance-books:xero:' + f.state.nativeBooksId])
      const pending = settle(f.service.configure(f.state.actor, f.connection.id, input))
      let later: Awaited<ReturnType<typeof createFinanceHumanAuthority>> | undefined
      try {
        await waitEdges(observer, blocker)
        if (failure === 'withdrawal') {
          await retireArchivedTeamAccess(f.prisma, {
            externalOrgId: f.org.externalOrgId!, externalTeamId: f.team.externalTeamId! })
          later = await createFinanceHumanAuthority(f.prisma, { ...f.state.actor,
            actionContext: { ...f.state.actor.actionContext, uoaIdentity: {
              ...f.state.actor.actionContext.uoaIdentity!, tokenVersion: 2 } } }, [f.team.externalTeamId!])
          t.after(later.close)
          await later.admit()
        } else if (failure === 'expiry') f.human.state.now = Date.now() + 120_000
        else await f.prisma.policyRule.delete({ where: { id: f.grants.find(g => g.action === 'admin')!.id } })
      } finally { await holder.query('COMMIT') }
      const outcome = await pending
      assert.equal(outcome.ok, false)
      if (!outcome.ok) assert.equal((outcome.error as { code: string }).code, failure === 'withdrawal'
        ? 'FINANCE_BOOKS_AUTHORITY_DENIED' : failure === 'expiry'
          ? 'FINANCE_BOOKS_AUTHORITY_UNAVAILABLE' : 'FINANCE_BOOKS_POLICY_ADMIN_DENIED')
      assert.equal(await f.prisma.financeBooksBinding.count({ where: { connectionId: f.connection.id } }), 0)
      if (later) assert.equal((await f.service.read(await later.admit(), f.connection.id)).binding, null,
        'a later admitted original is usable only by its own request, never by the held earlier one')
    })
