import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { Client } from 'pg'
import { upsertOverride, deleteOverride } from '@nessie/mcp-manage'
import { createBooksFixture, booksDbAvailable } from './finance-books-fixture.js'

const dbTest = booksDbAvailable ? test : test.skip
type Fixture = Awaited<ReturnType<typeof createBooksFixture>>
type Mutation = 'insert' | 'update' | 'delete'
const xero = { transport: 'first_party', provider: 'xero' }
const remote = { transport: 'http', url: 'https://synthetic.example.test/mcp', provider: 'xero' }
const connect = async (t: TestContext) => {
  const pg = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000 })
  await pg.connect()
  t.after(async () => { try { await pg.query('ROLLBACK') } finally { await pg.end() } })
  await pg.query("SET lock_timeout = '5s'")
  await pg.query("SET statement_timeout = '8s'")
  return pg
}
const fixture = async (t: TestContext, nonXero = false) => {
  const f = await createBooksFixture(); t.after(f.close)
  if (nonXero) await f.prisma.mcpCatalogEntry.update({ where: { id: f.catalog.id },
    data: { defaultTransportConfig: remote } })
  return f
}
const version = async (pg: Client, connectionId: string) => (await pg.query<{ version: string }>(
  'SELECT finance_books_version AS version FROM mcp_server_instances WHERE id = $1::uuid',
  [connectionId])).rows[0]!.version
const source = (pg: Client, catalogId: string, config: object) => pg.query(
  'UPDATE mcp_catalog_entries SET default_transport_config = $2::jsonb WHERE id = $1::uuid',
  [catalogId, JSON.stringify(config)])
const mutate = (pg: Client, f: Fixture, action: Mutation, ref = 'secret_synthetic_replacement') => {
  if (action === 'insert') return pg.query('INSERT INTO mcp_server_credential_overrides '
    + '(id, instance_id, principal_type, principal_id, credential_ref, updated_at) '
    + "VALUES ($1::uuid, $2::uuid, 'user', $3::uuid, $4, now())",
  [randomUUID(), f.connection.id, randomUUID(), ref])
  if (action === 'delete') return pg.query('DELETE FROM mcp_server_credential_overrides '
    + "WHERE instance_id = $1::uuid AND principal_type = 'user' AND principal_id = $2::uuid",
  [f.connection.id, f.user.id])
  return pg.query('UPDATE mcp_server_credential_overrides SET credential_ref = $3 '
    + "WHERE instance_id = $1::uuid AND principal_type = 'user' AND principal_id = $2::uuid",
  [f.connection.id, f.user.id, ref])
}
const busy = async (work: Promise<unknown>) => {
  const started = Date.now()
  await assert.rejects(work, (error: unknown) => error instanceof Error && 'code' in error && error.code === '55P03')
  assert.ok(Date.now() - started < 3000, 'must refuse without waiting for lock_timeout/deadlock detection')
}
const waitEdge = async (observer: Client, holder: Client) => {
  const pid = (await holder.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid
  const deadline = Date.now() + 4000
  while (Date.now() < deadline) {
    const waiting = await observer.query('SELECT pid FROM pg_stat_activity WHERE datname = current_database() '
      + "AND wait_event_type = 'Lock' AND $1::integer = ANY(pg_blocking_pids(pid))", [pid])
    if (waiting.rowCount) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('the supported Finance mutation must reach the held PostgreSQL lock')
}

for (const transport of ['http', 'sse'] as const)
  dbTest('unrelated ' + transport + ' overrides and catalogue writes ignore a held instance',
    { timeout: 30000 }, async t => {
      const f = await fixture(t, true); const holder = await connect(t); const writer = await connect(t)
      await source(writer, f.catalog.id, { ...remote, transport })
      const before = await version(writer, f.connection.id)
      await holder.query('BEGIN')
      await holder.query('SELECT id FROM mcp_server_instances WHERE id = $1::uuid FOR UPDATE', [f.connection.id])
      try {
        // Existing override upsert and delete exercise the shared public writer, not a copied implementation.
        await upsertOverride(f.prisma, { instanceId: f.connection.id, principalType: 'user',
          principalId: f.user.id, credentialRef: 'secret_synthetic_updated' })
        assert.equal((await writer.query('SELECT credential_ref FROM mcp_server_credential_overrides '
          + 'WHERE instance_id = $1::uuid', [f.connection.id])).rows[0]?.credential_ref, 'secret_synthetic_updated')
        assert.equal(await deleteOverride(f.prisma, { instanceId: f.connection.id,
          principalType: 'user', principalId: f.user.id }), true)
        await writer.query('UPDATE mcp_catalog_entries SET auth_config = $2::jsonb WHERE id = $1::uuid',
          [f.catalog.id, JSON.stringify({ synthetic: true })])
        await writer.query("UPDATE mcp_catalog_entries SET auth_method = 'bearer' WHERE id = $1::uuid", [f.catalog.id])
        await source(writer, f.catalog.id, { ...remote, transport, url: 'https://changed.example.test/mcp' })
        assert.equal(await version(writer, f.connection.id), before)
      } finally { await holder.query('ROLLBACK') }
      assert.equal(await f.prisma.financeBooksPreparation.count({ where: { connectionId: f.connection.id } }), 0)
      assert.equal(await f.prisma.financeBooksBinding.count({ where: { connectionId: f.connection.id } }), 0)
    })

for (const action of ['insert', 'update', 'delete'] as const)
  dbTest('non-Xero ' + action + ' keeps its generation under a non-key instance writer', async t => {
    const f = await fixture(t, true); const holder = await connect(t); const writer = await connect(t)
    const before = await version(writer, f.connection.id)
    await holder.query('BEGIN')
    // INSERT still owes the ordinary instance FK a KEY SHARE lock. NO KEY UPDATE is compatible with it.
    await holder.query('SELECT id FROM mcp_server_instances WHERE id = $1::uuid FOR NO KEY UPDATE', [f.connection.id])
    try { assert.equal((await mutate(writer, f, action)).rowCount, 1) }
    finally { await holder.query('ROLLBACK') }
    assert.equal(await version(writer, f.connection.id), before)
  })

dbTest('non-Xero personal callback fields, reset and tenant changes leave unused versions alone', async t => {
  const f = await fixture(t, true); const pg = await connect(t)
  const before = await version(pg, f.connection.id)
  await f.prisma.mcpServerInstance.update({ where: { id: f.connection.id }, data: {
    credentialRef: 'secret_synthetic_default', scopeType: 'user', scopeId: f.user.id,
    lifecycleState: 'pending_setup', transportConfig: { tenant: { id: randomUUID() } } } })
  assert.equal(await version(pg, f.connection.id), before)
})

for (const action of ['insert', 'update', 'delete'] as const)
  dbTest('Xero ' + action + ' and source changes retain NOWAIT instance fencing', async t => {
    const f = await fixture(t); const holder = await connect(t); const writer = await connect(t)
    const prepared = await f.declaration()
    const accepted = await f.service.configure(f.state.actor, f.connection.id, prepared)
    const before = await version(writer, f.connection.id)
    await holder.query('BEGIN')
    await holder.query('SELECT id FROM mcp_server_instances WHERE id = $1::uuid FOR UPDATE', [f.connection.id])
    try {
      await busy(mutate(writer, f, action))
      await busy(source(writer, f.catalog.id, remote))
      await busy(writer.query('UPDATE mcp_catalog_entries SET auth_config = $2::jsonb WHERE id = $1::uuid',
        [f.catalog.id, JSON.stringify({ synthetic: true })]))
    } finally { await holder.query('ROLLBACK') }
    assert.equal(await version(writer, f.connection.id), before)
    assert.equal((await f.prisma.financeBooksBinding.findUniqueOrThrow({
      where: { id: accepted.binding.generationId } })).retiredAt, null)
    assert.equal(await f.prisma.financeBooksPreparation.count({ where: { id: prepared.preparationId } }), 1)
  })

for (const evidence of ['preparation', 'expired-preparation', 'active-binding', 'retired-binding'] as const)
  dbTest('non-Xero with retained ' + evidence + ' still fences credentials and source changes',
    { timeout: 30000 }, async t => {
      const f = await fixture(t); const pg = await connect(t); const holder = await connect(t)
      const prepared = evidence === 'expired-preparation' ? null : await f.declaration()
      if (!prepared) {
        // The ONLY preparation is expired synthetic evidence, never an authority or an accepted declaration.
        await f.prisma.financeBooksPreparation.create({ data: { organizationId: f.org.id, teamId: f.team.id,
          actorId: f.user.id, connectionId: f.connection.id, connectionVersion: await version(pg, f.connection.id),
          nativeBooksId: f.state.nativeBooksId, sourceIdentity: '0'.repeat(64), credentialHash: '1'.repeat(64),
          createdAt: new Date(Date.now() - 180000), expiresAt: new Date(Date.now() - 60000) } })
      }
      if (prepared && (evidence === 'active-binding' || evidence === 'retired-binding')) {
        const accepted = await f.service.configure(f.state.actor, f.connection.id, prepared)
        if (evidence === 'retired-binding') await f.service.retire(f.state.actor, f.connection.id,
          { contractVersion: 1, generationId: accepted.binding.generationId })
      }
      const beforeDeparture = await version(pg, f.connection.id)
      await source(pg, f.catalog.id, remote)
      assert.notEqual(await version(pg, f.connection.id), beforeDeparture, 'Xero departure invalidates preparations')
      const preparations = await f.prisma.financeBooksPreparation.findMany({ where: { connectionId: f.connection.id } })
      const bindings = await f.prisma.financeBooksBinding.findMany({ where: { connectionId: f.connection.id } })
      assert.ok(bindings.every(row => row.retiredAt !== null), 'departure retires any active generation')
      await holder.query('BEGIN')
      await holder.query('SELECT id FROM mcp_server_instances WHERE id = $1::uuid FOR UPDATE', [f.connection.id])
      try {
        for (const action of ['insert', 'update', 'delete'] as const) await busy(mutate(pg, f, action))
        await busy(source(pg, f.catalog.id, { ...remote, url: 'https://changed.example.test/mcp' }))
      } finally { await holder.query('ROLLBACK') }
      const beforeCredential = await version(pg, f.connection.id)
      await mutate(pg, f, 'update')
      assert.notEqual(await version(pg, f.connection.id), beforeCredential)
      const beforeCatalogue = await version(pg, f.connection.id)
      await source(pg, f.catalog.id, { ...remote, url: 'https://changed.example.test/mcp' })
      assert.notEqual(await version(pg, f.connection.id), beforeCatalogue)
      assert.deepEqual(await f.prisma.financeBooksPreparation.findMany({
        where: { connectionId: f.connection.id } }), preparations)
      assert.deepEqual(await f.prisma.financeBooksBinding.findMany({
        where: { connectionId: f.connection.id } }), bindings)
    })

for (const action of ['insert', 'update', 'delete'] as const)
  dbTest('an uncommitted skipped ' + action + ' excludes catalogue activation until it commits',
    { timeout: 30000 }, async t => {
      const f = await fixture(t, true); const credential = await connect(t); const catalog = await connect(t)
      const before = await version(catalog, f.connection.id)
      await credential.query('BEGIN')
      try {
        assert.equal((await mutate(credential, f, action)).rowCount, 1)
        assert.equal(await version(catalog, f.connection.id), before, 'non-Xero override skipped generation rotation')
        const pid = (await credential.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid
        assert.equal((await catalog.query("SELECT count(*)::integer AS n FROM pg_locks WHERE pid = $1 "
          + "AND locktype = 'advisory' AND mode = 'ShareLock' AND granted", [pid])).rows[0]?.n, 1)
        await busy(source(catalog, f.catalog.id, xero))
        assert.deepEqual((await catalog.query('SELECT default_transport_config FROM mcp_catalog_entries '
          + 'WHERE id = $1::uuid', [f.catalog.id])).rows[0]?.default_transport_config, remote)
        assert.equal(await version(catalog, f.connection.id), before, 'failed activation is atomic')
      } finally { await credential.query('COMMIT') }
      await source(catalog, f.catalog.id, xero)
      assert.notEqual(await version(catalog, f.connection.id), before)
    })

for (const action of ['insert', 'update', 'delete'] as const)
  dbTest('uncommitted activation refuses ' + action + ' even while its visible source is non-Xero',
    { timeout: 30000 }, async t => {
      const f = await fixture(t, true); const catalog = await connect(t); const credential = await connect(t)
      const before = await version(credential, f.connection.id)
      await catalog.query('BEGIN')
      try {
        await source(catalog, f.catalog.id, xero)
        assert.deepEqual((await credential.query('SELECT default_transport_config FROM mcp_catalog_entries '
          + 'WHERE id = $1::uuid', [f.catalog.id])).rows[0]?.default_transport_config, remote)
        await busy(mutate(credential, f, action))
      } finally { await catalog.query('COMMIT') }
      const activated = await version(credential, f.connection.id)
      assert.notEqual(activated, before)
      await mutate(credential, f, action)
      assert.notEqual(await version(credential, f.connection.id), activated, 'retry sees Xero and fences')
    })

for (const destinationXero of [false, true])
  dbTest('instance reassignment cannot escape a skipped override guard to ' + (destinationXero ? 'Xero' : 'non-Xero'),
    { timeout: 30000 }, async t => {
      const f = await fixture(t, true); const other = await fixture(t, !destinationXero)
      const credential = await connect(t); const instance = await connect(t)
      const before = await version(instance, f.connection.id)
      await credential.query('BEGIN')
      try {
        await mutate(credential, f, 'update')
        await busy(instance.query('UPDATE mcp_server_instances SET id = $2::uuid WHERE id = $1::uuid',
          [f.connection.id, randomUUID()]))
        await busy(instance.query('UPDATE mcp_server_instances SET catalog_entry_id = $2::uuid WHERE id = $1::uuid',
          [f.connection.id, other.catalog.id]))
      } finally { await credential.query('COMMIT') }
      await instance.query('UPDATE mcp_server_instances SET catalog_entry_id = $2::uuid WHERE id = $1::uuid',
        [f.connection.id, other.catalog.id])
      if (destinationXero) assert.notEqual(await version(instance, f.connection.id), before)
      else {
        assert.equal(await version(instance, f.connection.id), before)
        await source(instance, other.catalog.id, xero)
        assert.notEqual(await version(instance, f.connection.id), before)
      }
    })

dbTest('override moves fence both endpoints and preserve a wholly unrelated endpoint generation', async t => {
  const f = await fixture(t); const other = await fixture(t, true)
  const pg = await connect(t); const holder = await connect(t)
  await f.service.configure(f.state.actor, f.connection.id, await f.declaration())
  const original = await version(pg, f.connection.id); const unrelated = await version(pg, other.connection.id)
  await holder.query('BEGIN')
  await holder.query('SELECT id FROM mcp_server_instances WHERE id = $1::uuid FOR UPDATE', [f.connection.id])
  const move = () => pg.query('UPDATE mcp_server_credential_overrides SET instance_id = $3::uuid '
    + "WHERE instance_id = $1::uuid AND principal_type = 'user' AND principal_id = $2::uuid",
  [f.connection.id, f.user.id, other.connection.id])
  try { await busy(move()) } finally { await holder.query('ROLLBACK') }
  await move()
  const afterDeparture = await version(pg, f.connection.id)
  assert.notEqual(afterDeparture, original)
  assert.equal(await version(pg, other.connection.id), unrelated)
  assert.ok((await f.prisma.financeBooksBinding.findFirstOrThrow({
    where: { connectionId: f.connection.id } })).retiredAt)
  await pg.query('UPDATE mcp_server_credential_overrides SET instance_id = $3::uuid '
    + "WHERE instance_id = $1::uuid AND principal_type = 'user' AND principal_id = $2::uuid",
  [other.connection.id, f.user.id, f.connection.id])
  assert.notEqual(await version(pg, f.connection.id), afterDeparture)
  assert.equal(await version(pg, other.connection.id), unrelated)
})

dbTest('no-op override refresh preserves accepted books; principal changes invalidate them', async t => {
  const f = await fixture(t); const pg = await connect(t); const holder = await connect(t)
  const accepted = await f.service.configure(f.state.actor, f.connection.id, await f.declaration())
  const before = await version(pg, f.connection.id)
  await holder.query('BEGIN')
  await holder.query('SELECT id FROM mcp_server_instances WHERE id = $1::uuid FOR UPDATE', [f.connection.id])
  try {
    await mutate(pg, f, 'update', f.credentialRef)
    assert.equal(await version(pg, f.connection.id), before)
    await busy(pg.query('UPDATE mcp_server_credential_overrides SET principal_id = $3::uuid '
      + 'WHERE instance_id = $1::uuid AND principal_id = $2::uuid', [f.connection.id, f.user.id, randomUUID()]))
  } finally { await holder.query('ROLLBACK') }
  await pg.query("UPDATE mcp_server_credential_overrides SET principal_type = 'team' "
    + 'WHERE instance_id = $1::uuid AND principal_id = $2::uuid', [f.connection.id, f.user.id])
  assert.notEqual(await version(pg, f.connection.id), before)
  assert.ok((await f.prisma.financeBooksBinding.findUniqueOrThrow({
    where: { id: accepted.binding.generationId } })).retiredAt)
})

for (const phase of ['claim', 'retirement'] as const)
  dbTest('pending Xero ' + phase + ' retains instance fencing for callback and catalogue writers',
    { timeout: 30000 }, async t => {
      const f = await fixture(t); const holder = await connect(t); const observer = await connect(t)
      const input = await f.declaration()
      const accepted = phase === 'retirement' ? await f.service.configure(f.state.actor, f.connection.id, input) : null
      await holder.query('BEGIN')
      if (accepted) await holder.query('SELECT id FROM finance_books_bindings WHERE id = $1::uuid FOR UPDATE',
        [accepted.binding.generationId])
      else await holder.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
        ['finance-books:xero:' + f.state.nativeBooksId])
      const pending = (accepted ? f.service.retire(f.state.actor, f.connection.id, {
        contractVersion: 1, generationId: accepted.binding.generationId })
        : f.service.configure(f.state.actor, f.connection.id, input)).then(value => ({ value }),
        (error: unknown) => ({ error }))
      try {
        await waitEdge(observer, holder)
        await busy(mutate(observer, f, 'update'))
        await busy(source(observer, f.catalog.id, remote))
      } finally { await holder.query('COMMIT') }
      const result = await pending
      if ('error' in result) throw result.error
      assert.equal(Boolean(result.value.binding.retiredAt), phase === 'retirement')
      assert.equal(await f.prisma.financeBooksPreparation.count({ where: { id: input.preparationId } }), 1)
    })


dbTest('a non-Xero catalogue fences retained connections without locking an unused sibling', async t => {
  const f = await fixture(t); const writer = await connect(t); const holder = await connect(t)
  await f.declaration()
  await source(writer, f.catalog.id, remote)
  const sibling = await f.prisma.mcpServerInstance.create({ data: { organizationId: f.org.id,
    catalogEntryId: f.catalog.id, installedBy: f.user.id, scopeType: 'user', scopeId: f.user.id,
    lifecycleState: 'active' } })
  const retained = await version(writer, f.connection.id)
  await holder.query('BEGIN')
  await holder.query('SELECT id FROM mcp_server_instances WHERE id = $1::uuid FOR UPDATE', [sibling.id])
  try {
    await source(writer, f.catalog.id, { ...remote, url: 'https://changed.example.test/mcp' })
    const changed = await version(writer, f.connection.id)
    assert.notEqual(changed, retained)
    assert.equal(await version(writer, sibling.id), sibling.financeBooksVersion)
    await busy(source(writer, f.catalog.id, xero))
    assert.equal(await version(writer, f.connection.id), changed, 'partial activation version writes roll back')
    assert.equal(await version(writer, sibling.id), sibling.financeBooksVersion)
  } finally { await holder.query('ROLLBACK') }
})

dbTest('a skipped override allows unrelated source edits and activation on another connection', async t => {
  const f = await fixture(t, true); const other = await fixture(t, true)
  const credential = await connect(t); const catalog = await connect(t)
  const before = await version(catalog, f.connection.id)
  const otherBefore = await version(catalog, other.connection.id)
  await credential.query('BEGIN')
  try {
    await mutate(credential, f, 'update')
    await source(catalog, f.catalog.id, { ...remote, url: 'https://changed.example.test/mcp' })
    assert.equal(await version(catalog, f.connection.id), before)
    await source(catalog, other.catalog.id, xero)
    assert.notEqual(await version(catalog, other.connection.id), otherBefore)
  } finally { await credential.query('COMMIT') }
})

dbTest('catalogue Xero departure and reactivation never revive an old preparation or generation', async t => {
  const f = await fixture(t); const pg = await connect(t)
  const input = await f.declaration()
  const accepted = await f.service.configure(f.state.actor, f.connection.id, input)
  const before = await version(pg, f.connection.id)
  await source(pg, f.catalog.id, remote)
  const departed = await version(pg, f.connection.id)
  assert.notEqual(departed, before)
  await source(pg, f.catalog.id, xero)
  assert.notEqual(await version(pg, f.connection.id), departed)
  await assert.rejects(f.service.configure(f.state.actor, f.connection.id, { ...input, key: randomUUID() }),
    { code: 'FINANCE_BOOKS_BINDING_CHANGED' })
  assert.ok((await f.prisma.financeBooksBinding.findUniqueOrThrow({
    where: { id: accepted.binding.generationId } })).retiredAt)
  const prepared = await f.declaration()
  const current = await f.service.configure(f.state.actor, f.connection.id, prepared)
  assert.notEqual(current.binding.generationId, accepted.binding.generationId)
})

dbTest('canonical instance-first credential placement can update its catalogue in the same transaction', async t => {
  const f = await fixture(t); const pg = await connect(t)
  const accepted = await f.service.configure(f.state.actor, f.connection.id, await f.declaration())
  const before = await version(pg, f.connection.id)
  await pg.query('BEGIN')
  try {
    await pg.query('SELECT id FROM mcp_server_instances WHERE id = $1::uuid FOR UPDATE', [f.connection.id])
    await mutate(pg, f, 'update')
    const placed = await version(pg, f.connection.id)
    assert.notEqual(placed, before)
    await pg.query('UPDATE mcp_catalog_entries SET auth_config = $2::jsonb WHERE id = $1::uuid',
      [f.catalog.id, JSON.stringify({ synthetic: true })])
    assert.notEqual(await version(pg, f.connection.id), placed, 'own shared guard can upgrade without a lock inversion')
  } finally { await pg.query('COMMIT') }
  assert.ok((await f.prisma.financeBooksBinding.findUniqueOrThrow({
    where: { id: accepted.binding.generationId } })).retiredAt)
})

for (const isolation of ['REPEATABLE READ', 'SERIALIZABLE'] as const)
  dbTest(isolation + ' override cannot skip an activation committed after its source snapshot',
    { timeout: 30000 }, async t => {
      const f = await fixture(t, true); const credential = await connect(t); const catalog = await connect(t)
      const before = await version(catalog, f.connection.id)
      await credential.query('BEGIN ISOLATION LEVEL ' + isolation)
      try {
        assert.deepEqual((await credential.query('SELECT default_transport_config FROM mcp_catalog_entries '
          + 'WHERE id = $1::uuid', [f.catalog.id])).rows[0]?.default_transport_config, remote)
        await source(catalog, f.catalog.id, xero)
        assert.notEqual(await version(catalog, f.connection.id), before)
        await assert.rejects(mutate(credential, f, 'update'),
          (error: unknown) => error instanceof Error && 'code' in error && error.code === '40001')
      } finally { await credential.query('ROLLBACK') }
      assert.equal((await catalog.query('SELECT credential_ref FROM mcp_server_credential_overrides '
        + 'WHERE instance_id = $1::uuid', [f.connection.id])).rows[0]?.credential_ref, f.credentialRef)
      await mutate(credential, f, 'update')
    })
