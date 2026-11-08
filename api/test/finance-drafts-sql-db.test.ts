import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { Client } from 'pg'
import { PrismaClient, type FinanceDraft } from '@prisma/client'
import { createFinanceDraftFixture } from './finance-drafts-fixture.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceDraftService } from '../src/services/finance-drafts/service.js'
import { financeDraftHash } from '../src/services/finance-drafts/receipts.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
const settle = <T>(promise: Promise<T>) => promise.then(value => ({ ok: true as const, value }),
  (error: unknown) => ({ ok: false as const, error }))
type Fixture = Awaited<ReturnType<typeof createFinanceDraftFixture>>
const sqlState = (code: string) => (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === code
const connect = async (t: TestContext) => {
  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000 })
  await client.connect()
  t.after(async () => { await client.query('ROLLBACK'); await client.end() })
  await client.query("SET timezone = 'UTC'")
  await client.query("SET lock_timeout = '8s'")
  await client.query("SET statement_timeout = '10s'")
  return client
}
const fixture = async (t: TestContext) => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const client = await connect(t)
  assert.equal((await client.query('SHOW default_transaction_isolation')).rows[0].default_transaction_isolation,
    'read committed', 'the supported writer boundary is READ COMMITTED')
  return { f, client }
}
const transaction = async <T>(client: Client, work: () => Promise<T>) => {
  await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
  try {
    const result = await work()
    await client.query('COMMIT')
    return result
  } catch (error) { await client.query('ROLLBACK'); throw error }
}
const teamLock = (client: Client, f: Fixture) => client.query(
  "SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))", ['finance-drafts:' + f.org.id + ':' + f.team.id])
const snapshot = async (f: Fixture, ids: string[]) => ({
  drafts: await f.prisma.financeDraft.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } }),
  operations: await f.prisma.financeDraftOperation.findMany({ where: { draftId: { in: ids } }, orderBy: { id: 'asc' } }),
  events: await f.prisma.financeDraftEvent.findMany({ where: { draftId: { in: ids } }, orderBy: { sequence: 'asc' } }),
  audit: await f.prisma.auditLog.findMany({ where: { organizationId: f.org.id, resourceId: { in: ids } },
    orderBy: { id: 'asc' } }),
})
const seeded = async (f: Fixture) => {
  const body = f.request(); const result = await f.drafts.save(f.state.actor, body)
  const row = await f.prisma.financeDraft.findUniqueOrThrow({ where: { id: body.draftId } })
  return { body, result, row }
}
const payload = (row: FinanceDraft) => row.deletedAt ? { deleted: true } : {
  content: row.content, preview: row.preview, validation: row.validation,
  referenceObservations: row.referenceObservations,
}
const operation = async (client: Client, f: Fixture, row: FinanceDraft, action: string,
  outcome = 'committed', id = row.lastReceiptId) => {
  await client.query(
    'INSERT INTO finance_draft_operations (id, organization_id, team_id, actor_id, actor_subject, key, ' +
    'contract_version, input_hash, draft_id, action, outcome, revision) VALUES ' +
    '($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6::uuid, 1, $7, $8::uuid, $9, $10, $11)',
    [id, row.organizationId, row.teamId, f.state.actor.actor.actorId,
      f.state.actor.actionContext.uoaIdentity!.subject, randomUUID(), 'a'.repeat(64), row.id, action, outcome, row.revision])
}
const event = async (client: Client, row: FinanceDraft, action: string, content: unknown = payload(row),
  version = 1, organizationId = row.organizationId) => {
  await client.query(
    'INSERT INTO finance_draft_events (id, organization_id, team_id, draft_id, operation_id, ' +
    'contract_version, kind, revision, content, content_hash) VALUES ' +
    '($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6, $7, $8, $9::jsonb, $10)',
    [randomUUID(), organizationId, row.teamId, row.id, row.lastReceiptId, version, 'draft.' + action, row.revision,
      JSON.stringify(content), financeDraftHash(content)])
}
// Corruption injections only: this is not an alternative authenticated/audited Finance writer.
const advance = async (client: Client, row: FinanceDraft, changes: Partial<FinanceDraft> = {}) => {
  const next = { ...row, revision: row.revision + 1, lastReceiptId: randomUUID(), ...changes }
  await client.query(
    'UPDATE finance_drafts SET revision = $2, last_receipt_id = $3::uuid, content = $4::jsonb, preview = $5::jsonb, ' +
    'validation = $6::jsonb, reference_observations = $7::jsonb, saved_at = CURRENT_TIMESTAMP, ' +
    'deleted_at = $8::timestamp WHERE id = $1::uuid',
    [row.id, next.revision, next.lastReceiptId, JSON.stringify(next.content),
      next.preview === null ? null : JSON.stringify(next.preview), JSON.stringify(next.validation),
      JSON.stringify(next.referenceObservations), next.deletedAt])
  return next
}
const insertClone = async (client: Client, row: FinanceDraft, revision = 1, deletedAt: Date | null = null) => {
  const next = { ...row, id: randomUUID(), lastReceiptId: randomUUID(), revision, deletedAt }
  await client.query(
    'INSERT INTO finance_drafts (id, organization_id, team_id, authority_binding_id, native_object_id, native_record_id, ' +
    'revision, content, preview, validation, reference_observations, last_receipt_id, deleted_at) ' +
    'SELECT $2::uuid, organization_id, team_id, authority_binding_id, native_object_id, native_record_id, ' +
    '$3, content, preview, validation, reference_observations, $4::uuid, $5::timestamp ' +
    'FROM finance_drafts WHERE id = $1::uuid', [row.id, next.id, revision, next.lastReceiptId, deletedAt])
  return next
}
const waitEdge = async (observer: Client, blocker: number, waiter?: number) => {
  const deadline = Date.now() + 4000
  while (Date.now() < deadline) {
    const result = await observer.query<{ pid: number }>(
      'SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = $1 ' +
      'AND $2::integer = ANY(pg_blocking_pids(pid)) AND ($3::integer IS NULL OR pid = $3::integer)',
      ['Lock', blocker, waiter ?? null])
    if (result.rows[0]) return result.rows[0].pid
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('expected a pg_blocking_pids wait edge before releasing the writer')
}

dbTest('native create/save/delete retain exact receipts, snapshots, hashes and immutable history',
  { timeout: 30000 }, async t => {
    const { f, client } = await fixture(t)
    const { body, result } = await seeded(f)
    const initial = await snapshot(f, [body.draftId])
    const saved = await f.drafts.save(f.state.actor, { ...body, expectedRevision: 1, key: randomUUID(),
      content: f.content('record-1', '101') })
    const live = await f.prisma.financeDraft.findUniqueOrThrow({ where: { id: body.draftId } })
    const deleted = await f.drafts.delete(f.state.actor, { contractVersion: 1, key: randomUUID(),
      draftId: body.draftId, expectedRevision: 2 })
    assert.deepEqual([result.receipt.action, saved.receipt.action, deleted.receipt.action], ['create', 'save', 'delete'])
    const final = await snapshot(f, [body.draftId])
    assert.deepEqual(final.events.map(e => e.revision), [1, 2, 3])
    assert.deepEqual(final.events.map(e => e.kind), ['draft.create', 'draft.save', 'draft.delete'])
    assert.equal(final.operations.length, 3); assert.equal(final.audit.length, 3)
    assert.deepEqual(final.events[0], initial.events[0]); assert.deepEqual(final.events[1]!.content, payload(live))
    assert.deepEqual(final.events[2]!.content, { deleted: true })
    for (const e of final.events) assert.equal(e.contentHash, financeDraftHash(e.content))
    assert.deepEqual(final.drafts[0]!.content, live.content)
    assert.deepEqual((await f.drafts.receipt(f.state.actor, body.key)).receipt, result.receipt)
    assert.equal((await f.drafts.save(f.state.actor, body)).replayed, true)
    await assert.rejects(f.drafts.get(f.state.actor, body.draftId), { code: 'FINANCE_DRAFT_GONE' })
    for (const sql of [
      'DELETE FROM finance_drafts WHERE id = $1::uuid',
      'UPDATE finance_drafts SET deleted_at = NULL, revision = 4 WHERE id = $1::uuid',
      'DELETE FROM finance_draft_events WHERE draft_id = $1::uuid',
      'UPDATE finance_draft_events SET kind = kind WHERE draft_id = $1::uuid',
      'DELETE FROM finance_draft_operations WHERE draft_id = $1::uuid',
      'UPDATE finance_draft_operations SET action = action WHERE draft_id = $1::uuid',
    ]) await assert.rejects(transaction(client, async () => { await client.query(sql, [body.draftId]) }), sqlState('P0001'))
    assert.deepEqual(await snapshot(f, [body.draftId]), final)
  })

dbTest('deferred checks reject action substitution and every accepted-snapshot mismatch with full rollback',
  { timeout: 30000 }, async t => {
    const { f, client } = await fixture(t)
    const { body, row } = await seeded(f)
    const before = await snapshot(f, [body.draftId])
    const cases: Array<{ name: string; action: string; content: unknown; deletedAt?: Date;
      changedContent?: FinanceDraft['content'] }> = [
      { name: 'live save with delete receipt', action: 'delete', content: { deleted: true },
        changedContent: f.content('record-1', '999') },
      { name: 'live save with create receipt', action: 'create', content: payload(row) },
      ...['content', 'preview', 'validation', 'referenceObservations'].map(key => ({
        name: key + ' differs', action: 'save', content: { ...payload(row), [key]: null },
      })),
      { name: 'extra event field', action: 'save', content: { ...payload(row), extra: true } },
      { name: 'tombstone with save receipt', action: 'save', deletedAt: new Date(), content: payload(row) },
      { name: 'wrong tombstone', action: 'delete', deletedAt: new Date(), content: { deleted: false } },
    ]
    for (const item of cases) {
      let staged = false
      await assert.rejects(transaction(client, async () => {
        await teamLock(client, f)
        const next = await advance(client, row, { deletedAt: item.deletedAt ?? null,
          content: item.changedContent ?? row.content })
        await operation(client, f, next, item.action); await event(client, next, item.action, item.content)
        staged = true
      }), sqlState('23514'), item.name)
      assert.equal(staged, true, item.name + ' must reach the deferred commit check')
      assert.deepEqual(await snapshot(f, [body.draftId]), before, item.name + ' must roll back all rows')
    }
    await assert.rejects(transaction(client, async () => {
      await teamLock(client, f)
      const next = await advance(client, row, { deletedAt: new Date(), content: f.content('record-1', '999') })
      await operation(client, f, next, 'delete'); await event(client, next, 'delete')
    }), sqlState('23514'), 'delete cannot replace retained content behind a tombstone event')
    assert.deepEqual(await snapshot(f, [body.draftId]), before)
  })

dbTest('creation starts at live revision one; eventless committed receipts and missing last receipts roll back',
  { timeout: 30000 }, async t => {
    const { f, client } = await fixture(t)
    const { body, row } = await seeded(f)
    const before = await snapshot(f, [body.draftId])
    for (const [revision, deletedAt] of [[7, null], [1, new Date()]] as const) {
      await assert.rejects(transaction(client, async () => {
        await teamLock(client, f); await insertClone(client, row, revision, deletedAt)
      }), sqlState('23514'))
    }
    let createdStaged = false
    await assert.rejects(transaction(client, async () => {
      await teamLock(client, f); const next = await insertClone(client, row)
      await operation(client, f, next, 'save'); await event(client, next, 'save'); createdStaged = true
    }), sqlState('23514'))
    assert.equal(createdStaged, true, 'an INSERT cannot be described as a save')
    const orgCount = await f.prisma.financeDraft.count({ where: { organizationId: f.org.id } })
    assert.equal(orgCount, 1, 'invalid creations must leave no row')
    let staged = false
    await assert.rejects(transaction(client, async () => {
      await operation(client, f, row, 'save', 'committed', randomUUID()); staged = true
    }), sqlState('23514'))
    assert.equal(staged, true, 'eventless committed receipt must fail at commit')
    for (const kind of ['missing-operation', 'missing-event']) {
      await assert.rejects(transaction(client, async () => {
        await teamLock(client, f); const next = await advance(client, row)
        if (kind === 'missing-event') await operation(client, f, next, 'save')
        else await client.query('SET CONSTRAINTS finance_draft_last_receipt_fk IMMEDIATE')
      }), error => sqlState(kind === 'missing-operation' ? '23503' : '23514')(error))
    }
    assert.deepEqual(await snapshot(f, [body.draftId]), before)
  })

dbTest('event versions, scope and cardinality cannot substitute for matching transition evidence',
  { timeout: 30000 }, async t => {
    const { f, client } = await fixture(t)
    const { body, row } = await seeded(f)
    const before = await snapshot(f, [body.draftId])
    for (const item of ['version', 'scope', 'duplicate']) {
      await assert.rejects(transaction(client, async () => {
        await teamLock(client, f); const next = await advance(client, row)
        await operation(client, f, next, 'save')
        await event(client, next, 'save', payload(next), item === 'version' ? 2 : 1,
          item === 'scope' ? randomUUID() : row.organizationId)
        if (item === 'duplicate') await event(client, next, 'save')
      }), sqlState(item === 'scope' ? 'P0001' : item === 'duplicate' ? '23505' : '23514'))
      assert.deepEqual(await snapshot(f, [body.draftId]), before)
    }
  })

dbTest('captured transitions survive later revisions in one commit without rewriting prior history',
  { timeout: 30000 }, async t => {
    const { f, client } = await fixture(t)
    const { body, row } = await seeded(f)
    const original = await snapshot(f, [body.draftId])
    const rows = await transaction(client, async () => {
      await teamLock(client, f)
      const created = await insertClone(client, row)
      await operation(client, f, created, 'create'); await event(client, created, 'create')
      const saved = await advance(client, created, { content: f.content('record-1', '102') })
      await operation(client, f, saved, 'save'); await event(client, saved, 'save')
      const deleted = await advance(client, saved, { deletedAt: new Date() })
      await operation(client, f, deleted, 'delete'); await event(client, deleted, 'delete')
      return [created, saved, deleted]
    })
    const retained = await snapshot(f, [rows[0]!.id])
    assert.deepEqual(retained.events.map(e => e.content), rows.map(payload))
    assert.equal(retained.operations.length, 3); assert.equal(retained.events.length, 3)
    assert.equal(retained.drafts[0]!.revision, 3); assert.ok(retained.drafts[0]!.deletedAt)
    assert.equal(retained.audit.length, 0, 'arbitrary DML does not establish an authenticated audit effect')
    assert.deepEqual(await snapshot(f, [body.draftId]), original)
  })

dbTest('reserved unknown sentinel remains eventless and immutable and still blocks a real service delete',
  { timeout: 30000 }, async t => {
    const { f, client } = await fixture(t)
    const { body, row } = await seeded(f)
    await transaction(client, () => operation(client, f, row, 'future-effect-fixture', 'unknown', randomUUID()))
    const before = await snapshot(f, [body.draftId])
    await assert.rejects(f.drafts.delete(f.state.actor, { contractVersion: 1, key: randomUUID(),
      draftId: row.id, expectedRevision: 1 }), { code: 'FINANCE_DRAFT_EFFECT_UNRESOLVED' })
    await assert.rejects(transaction(client, async () => {
      await teamLock(client, f); await advance(client, row, { deletedAt: new Date() })
    }), (error: unknown) => sqlState('P0001')(error) && (error as Error).message.includes('unresolved effects'))
    for (const sql of [
      "UPDATE finance_draft_operations SET outcome = 'not_applied' WHERE draft_id = $1::uuid AND outcome = 'unknown'",
      "DELETE FROM finance_draft_operations WHERE draft_id = $1::uuid AND outcome = 'unknown'",
    ]) await assert.rejects(transaction(client, async () => { await client.query(sql, [row.id]) }), sqlState('P0001'))
    assert.deepEqual(await snapshot(f, [body.draftId]), before)
    assert.equal(before.operations.length, 2); assert.equal(before.events.length, 1)
  })

dbTest('row-first DML refuses the busy team lock while a real service save waits for that row',
  { timeout: 30000 }, async t => {
    const { f, client: direct } = await fixture(t)
    const observer = await connect(t)
    const replicaDb = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL! } },
      transactionOptions: { isolationLevel: 'ReadCommitted', timeout: 15000, maxWait: 3000 } })
    t.after(() => replicaDb.$disconnect())
    const replica = createFinanceDraftService({ ...f.deps, prisma: replicaDb })
    const { body, row } = await seeded(f)
    const directPid = (await direct.query('SELECT pg_backend_pid() AS pid')).rows[0].pid as number
    await direct.query('BEGIN ISOLATION LEVEL READ COMMITTED')
    await direct.query('SELECT id FROM finance_drafts WHERE id = $1::uuid FOR UPDATE', [row.id])
    const saving = settle(replica.save(f.state.actor, { ...body, key: randomUUID(), expectedRevision: 1,
      content: f.content('record-1', '103') }))
    let competing: ReturnType<typeof settle> | undefined
    try {
      const servicePid = await waitEdge(observer, directPid)
      competing = settle(f.drafts.save(f.state.actor, { ...body, key: randomUUID(), expectedRevision: 1,
        content: f.content('record-1', '104') }))
      const secondPid = await waitEdge(observer, servicePid)
      const locks = await observer.query(
        "SELECT count(*)::integer AS count FROM pg_locks WHERE pid = $1 AND locktype = 'advisory' AND NOT granted",
        [secondPid])
      assert.equal(locks.rows[0].count, 1, 'a second real service must wait for the team lock before touching the row')
      const started = Date.now()
      await assert.rejects(advance(direct, row), (error: unknown) => sqlState('55P03')(error)
        && (error as Error).message.includes('writer must acquire the team lock'),
      'busy trigger must refuse, never wait for a deadlock')
      assert.ok(Date.now() - started < 3000, 'refusal must precede the configured 8s lock timeout')
    } finally {
      await direct.query('ROLLBACK')
      // Let both observed services finish normally; never cancel either backend.
      const saved = await saving
      const stale = competing ? await competing : null
      if (!saved.ok) throw saved.error
      if (stale) {
        assert.equal(stale.ok, false, 'the second service must recheck the revision after waiting')
        if (!stale.ok) assert.equal((stale.error as { code: string }).code, 'FINANCE_DRAFT_REVISION_CONFLICT')
      }
    }
    const final = await snapshot(f, [row.id])
    assert.equal(final.drafts[0]!.revision, 2)
    assert.equal(final.operations.length, 2); assert.equal(final.events.length, 2); assert.equal(final.audit.length, 2)
    assert.deepEqual(final.drafts[0]!.content, f.content('record-1', '103'))
    assert.deepEqual(final.events[1]!.content, payload(final.drafts[0]!))
  })
