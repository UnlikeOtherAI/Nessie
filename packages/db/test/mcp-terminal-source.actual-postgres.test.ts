import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { setTimeout } from 'node:timers/promises'
import type { Prisma } from '@prisma/client'
import { Client } from 'pg'
import { assertOriginalMcpCredentialUse, captureOriginalMcpCredentialUse, enqueueQueueJob,
  withAdmittedTeamScope, type OriginalMcpCredentialUse } from '../src/index.js'
import { createMaintenanceFixture } from './helpers/maintenance-fixture.js'
import { createMcpExecutionFixture, type McpExecutionFixture } from './helpers/mcp-execution-fixture.js'

type PauseMetadata = { triggerId: string; healthRevision: number; reason: string; status: string }
const prepare = async (tx: Prisma.TransactionClient, use: OriginalMcpCredentialUse) => {
  const rows = await tx.$queryRawUnsafe<Array<{ metadata: PauseMetadata }>>(
    'SELECT security.prepare_original_mcp_trigger_pause($1::uuid) AS metadata', use.useReceiptId)
  assert.equal(rows.length, 1)
  return rows[0]!.metadata
}
const pause = async (tx: Prisma.TransactionClient, use: OriginalMcpCredentialUse) => {
  const rows = await tx.$queryRawUnsafe<Array<{ metadata: PauseMetadata }>>(
    'SELECT security.pause_original_mcp_trigger($1::uuid) AS metadata', use.useReceiptId)
  assert.equal(rows.length, 1)
  return rows[0]!.metadata
}

test('the original rejected configured execution can commit only its exact terminal recovery effects', async (t) => {
  const f = await createMaintenanceFixture()
  for (const human of f.humans) await f.fixture.organizationMember.create({ data: {
    organizationId: f.org.id, userId: human.id, role: 'admin' } })
  for (const human of f.humans) await f.fixture.teamMember.create({ data: {
    userId: human.id, teamId: f.teams[0]!.id, role: 'admin' } })
  const executions = await createMcpExecutionFixture(f)
  const capture = (source: McpExecutionFixture) => source.scoped(async () => captureOriginalMcpCredentialUse(f.db, {
    instanceId: source.instance.id, credentialRef: source.secret.ref, triggerId: source.trigger.id }))
  const stage = async (tx: Prisma.TransactionClient, source: McpExecutionFixture, use: OriginalMcpCredentialUse) => {
    await tx.mcpCredentialFailure.upsert({ where: { instanceId_credentialRef_credentialEpoch: {
      instanceId: source.instance.id, credentialRef: source.secret.ref, credentialEpoch: use.credentialEpoch } },
    create: { instanceId: source.instance.id, credentialRef: source.secret.ref, useReceiptId: use.useReceiptId },
    update: {} })
    const dependency = await tx.agentTriggerMcpDependency.create({ data: { triggerId: source.trigger.id,
      instanceId: source.instance.id, credentialRef: source.secret.ref, useReceiptId: use.useReceiptId } })
    const message = await tx.message.create({ data: { threadId: source.thread.id, agentId: source.home.agent.id,
      role: 'assistant', content: 'Reconnect the original rejected connector.' } })
    const cardData = { organizationId: f.org.id, threadId: source.thread.id, messageId: message.id,
      originRunId: source.run.id, agentId: source.home.agent.id, requestedByUserId: f.humans[0]!.id,
      candidateCatalogEntryIds: [source.catalog.id], selectedCatalogEntryId: source.catalog.id,
      recoveryCredentialRef: source.secret.ref, recoveryUseReceiptId: use.useReceiptId,
      connectionBackend: 'mcp' as const, mcpInstanceId: source.instance.id, scopeType: 'user' as const,
      scopeId: f.humans[0]!.id, consentSnapshot: {}, offerCooldownUntil: new Date(Date.now()+60_000),
      expiresAt: new Date(Date.now()+60_000) }
    const card = await tx.agentAppConnectionRequest.create({ data: cardData })
    const metadata = await prepare(tx, use)
    assert.deepEqual(metadata, { triggerId: source.trigger.id, healthRevision: 1,
      reason: 'connector_credential_rejected', status: 'needs_reauthorization' })
    await tx.agentTriggerMcpDependency.update({ where: { id: dependency.id },
      data: { pausedHealthRevision: metadata.healthRevision, useReceiptId: use.useReceiptId } })
    await enqueueQueueJob(tx, { topic: 'trigger.health-alert', idempotencyKey: `trigger-health:${source.trigger.id}:1`,
      payload: { triggerId: source.trigger.id, healthRevision: metadata.healthRevision,
        reason: metadata.reason, status: metadata.status } })
    return { card, cardData, dependency, metadata }
  }
  try {
    await t.test('fresh confirmation renews only the same live original receipt after its admitted window expires', async () => {
      const source = await executions.create(), original = await source.scope()
      await f.fixture.$executeRawUnsafe(`UPDATE security.job_claim_receipts
        SET admission_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1::uuid`, source.proof.receiptId)
      await assert.rejects(withAdmittedTeamScope(original, async () => f.db.run.findUnique({
        where: { id: source.run.id } })))
      const renewed = await source.scope()
      for (const key of ['authorityRef', 'authorityFence', 'organizationId', 'teamId', 'principalId',
        'subjectVersion'] as const) assert.equal(renewed[key], original[key])
      const bounds = await f.fixture.$queryRawUnsafe<Array<{ bounded: boolean; source_unchanged: boolean }>>(`
        SELECT $2::bigint<=floor(extract(epoch FROM admission_expires_at)*1000) AS bounded,
          source_authority_ref=$3::uuid AND source_authority_fence=$4 AS source_unchanged
        FROM security.job_claim_receipts WHERE id=$1::uuid`, source.proof.receiptId, renewed.expiresAt,
      source.grant.id, source.grant.fence)
      assert.deepEqual(bounds, [{ bounded: true, source_unchanged: true }])
      await withAdmittedTeamScope(renewed, async () => {
        assert.equal((await f.db.run.findUniqueOrThrow({ where: { id: source.run.id } })).executorToken,
          source.run.executorToken)
      })
      await f.fixture.agentTrigger.update({ where: { id: source.trigger.id }, data: { enabled: false } })
      await assert.rejects(withAdmittedTeamScope(renewed, async () => f.db.run.findUnique({
        where: { id: source.run.id } })))
      await assert.rejects(source.scope())
      await source.settle()
    })
    await t.test('a genuine claimed job proves literal grammar, canonical parents and original mint before capture', async () => {
      const source = await executions.create(), use = await capture(source)
      await source.scoped(async () => {
        await assertOriginalMcpCredentialUse(f.db, use)
        await assert.rejects(captureOriginalMcpCredentialUse(f.db, { instanceId: source.instance.id,
          credentialRef: source.secret.ref, triggerId: randomUUID() }))
      })
      await f.fixture.queueJob.update({ where: { id: source.queue.id },
        data: { payload: { ...source.payload, unsupportedSource: true } } })
      await assert.rejects(capture(source))
      await f.fixture.queueJob.update({ where: { id: source.queue.id }, data: { payload: source.payload } })
      await f.scoped(0, async () => {
        const human = await captureOriginalMcpCredentialUse(f.db, { instanceId: source.instance.id,
          credentialRef: source.secret.ref, triggerId: source.trigger.id })
        await assert.rejects(prepare(f.db, human))
      })
      await source.settle()
    })
    await t.test('failure, canonical card, dependency revision and fixed child alert precede the final pause', async () => {
      const source = await executions.create(), use = await capture(source)
      const result = await source.scoped(async () => f.db.$transaction(async (tx) => {
        const staged = await stage(tx, source, use)
        assert.deepEqual(await pause(tx, use), staged.metadata)
        await assertOriginalMcpCredentialUse(tx, use)
        return { cardId: staged.card.id, dependencyId: staged.dependency.id }
      }))
      await assert.rejects(source.scoped(async () => assertOriginalMcpCredentialUse(f.db, use)))
      await f.scoped(0, async () => {
        const trigger = await f.db.agentTrigger.findUniqueOrThrow({ where: { id: source.trigger.id } })
        assert.equal(trigger.enabled, false); assert.equal(trigger.status, 'needs_reauthorization')
        assert.equal(trigger.healthRevision, 1); assert.equal(trigger.sourceAuthorityGeneration, 2n)
        assert.equal((await f.db.agentAppConnectionRequest.findUniqueOrThrow({
          where: { id: result.cardId } })).recoveryCredentialEpoch, use.credentialEpoch)
        assert.equal((await f.db.agentTriggerMcpDependency.findUniqueOrThrow({
          where: { id: result.dependencyId } })).pausedHealthRevision, 1)
      })
      await f.scoped(1, async () => {
        assert.equal(await f.db.agentAppConnectionRequest.findUnique({ where: { id: result.cardId } }), null)
        assert.equal(await f.db.agentTriggerMcpDependency.findUnique({ where: { id: result.dependencyId } }), null)
      })
      await source.settle()
    })
    await t.test('an unarmed transaction or missing canonical recovery effect cannot pause or stamp a future revision', async () => {
      const source = await executions.create(), use = await capture(source)
      await assert.rejects(source.scoped(async () => f.db.$transaction(async (tx) => {
        const dependency = await tx.agentTriggerMcpDependency.create({ data: { triggerId: source.trigger.id,
          instanceId: source.instance.id, credentialRef: source.secret.ref, useReceiptId: use.useReceiptId } })
        await tx.agentTriggerMcpDependency.update({ where: { id: dependency.id }, data: { pausedHealthRevision: 1 } })
      })))
      await assert.rejects(source.scoped(async () => f.db.$transaction(async (tx) => {
        await prepare(tx, use); await pause(tx, use)
      })))
      assert.equal((await f.fixture.agentTrigger.findUniqueOrThrow({ where: { id: source.trigger.id } })).enabled, true)
      await source.settle()
    })
    await t.test('a second routine proves its own source while preserving the first immutable rejection', async () => {
      const a = await executions.create(), first = await capture(a)
      await a.scoped(async () => f.db.$transaction(async (tx) => {
        await stage(tx, a, first); await pause(tx, first)
      }))
      await a.settle()
      const b = await executions.create(a), second = await capture(b)
      assert.equal(second.credentialEpoch, first.credentialEpoch)
      assert.notEqual(second.useReceiptId, first.useReceiptId)
      await b.scoped(async () => f.db.$transaction(async (tx) => {
        await stage(tx, b, second); await pause(tx, second)
      }))
      const failure = await f.fixture.mcpCredentialFailure.findUniqueOrThrow({ where: {
        instanceId_credentialRef_credentialEpoch: { instanceId: a.instance.id,
          credentialRef: a.secret.ref, credentialEpoch: first.credentialEpoch } } })
      assert.equal(failure.useReceiptId, first.useReceiptId)
      assert.equal(failure.originalAuthorityRef, a.proof.receiptId)
      assert.equal((await f.fixture.agentTrigger.findUniqueOrThrow({ where: { id: b.trigger.id } })).enabled, false)
      await assert.rejects(b.scoped(async () => assertOriginalMcpCredentialUse(f.db, second)))
      await b.settle()
    })
    await t.test('an original permit cannot cross xid or another job, trigger, generation, executor or bytes epoch', async () => {
      const a = await executions.create(), use = await capture(a)
      await a.scoped(async () => f.db.$transaction(async (tx) => {
        const metadata = await prepare(tx, use)
        assert.deepEqual(await prepare(tx, use), metadata)
      }))
      await assert.rejects(a.scoped(async () => f.db.$transaction(async (tx) => {
        await tx.agentTrigger.update({ where: { id: a.trigger.id }, data: { enabled: false,
          status: 'needs_reauthorization', healthReason: 'connector_credential_rejected', healthRevision: 1 } })
      })))
      const b = await executions.create()
      await assert.rejects(b.scoped(async () => f.db.$queryRawUnsafe(
        'SELECT security.prepare_original_mcp_trigger_pause($1::uuid)', use.useReceiptId)))
      await a.scoped(async () => assert.rejects(f.db.$queryRawUnsafe('SELECT * FROM security.mcp_health_terminal_permits')))
      await f.fixture.run.update({ where: { id: a.run.id }, data: { executorToken: randomUUID() } })
      await assert.rejects(a.scoped(async () => assertOriginalMcpCredentialUse(f.db, use)))
      await f.scoped(0, async () => f.db.mcpOAuthSecret.update({ where: { ref: b.secret.ref },
        data: { ciphertext: 'Owned replacement bytes' } }))
      const current = await capture(b)
      await f.fixture.agentTrigger.update({ where: { id: b.trigger.id }, data: { sourceAuthorityGeneration: 9n } })
      await assert.rejects(b.scoped(async () => assertOriginalMcpCredentialUse(f.db, current)))
      await a.settle(); await b.settle()
    })
    await t.test('guessed card destinations and duplicate original run/epoch cards refuse atomically', async () => {
      const source = await executions.create(), use = await capture(source)
      await assert.rejects(source.scoped(async () => f.db.$transaction(async (tx) => {
        const staged = await stage(tx, source, use)
        const message = await tx.message.create({ data: { threadId: source.thread.id, role: 'assistant',
          agentId: source.home.agent.id, content: 'Duplicate rejected card' } })
        await tx.agentAppConnectionRequest.create({ data: { ...staged.cardData, messageId: message.id } })
      })))
      await assert.rejects(source.scoped(async () => f.db.$transaction(async (tx) => {
        const staged = await stage(tx, source, use)
        await tx.agentAppConnectionRequest.create({ data: { ...staged.cardData,
          originRunId: randomUUID(), messageId: randomUUID() } })
      })))
      assert.equal(await f.fixture.mcpCredentialFailure.findFirst({ where: { useReceiptId: use.useReceiptId } }), null)
      await source.settle()
    })
    await t.test('natural use expiry behind the actual source lock refuses the pending prepare after the wait', async () => {
      const source = await executions.create(), use = await capture(source)
      await f.fixture.$executeRawUnsafe(`UPDATE security.mcp_credential_use_receipts
        SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1::uuid AND organization_id=$2::uuid`,
      use.useReceiptId, f.org.id)
      const lock = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
      await lock.connect(); await lock.query('BEGIN')
      await lock.query('SELECT pg_advisory_xact_lock(hashtextextended($1,2300))',
        [`nessie.parent.metadata.v1:${f.org.id}:${f.teams[0]!.id}`])
      let pending: Promise<void> | undefined
      try {
        pending = assert.rejects(source.scoped(async () => f.db.$transaction(async (tx) => prepare(tx, use))))
        let waiting = false
        for (let i = 0; i < 30 && !waiting; i += 1) {
          const rows = await f.fixture.$queryRawUnsafe<Array<{ waiting: boolean }>>(`SELECT EXISTS(
            SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event='advisory'
              AND query LIKE '%prepare_original_mcp_trigger_pause%') AS waiting`)
          waiting = rows[0]?.waiting === true
          if (!waiting) await setTimeout(50)
        }
        assert.equal(waiting, true); await setTimeout(2_200); await lock.query('COMMIT'); await pending
      } finally { await lock.query('ROLLBACK'); await lock.end(); await pending }
      assert.equal((await f.fixture.agentTrigger.findUniqueOrThrow({ where: { id: source.trigger.id } })).enabled, true)
      await source.settle()
    })
    await t.test('the natural original claim lease expires while canonical execution is locked', async () => {
      const source = await executions.create(undefined, 4), use = await capture(source)
      const original = await source.scope()
      const lock = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
      await lock.connect(); await lock.query('BEGIN')
      await lock.query('SELECT id FROM public.runs WHERE id=$1::uuid FOR UPDATE', [source.run.id])
      let pending: Promise<void> | undefined
      try {
        pending = assert.rejects(withAdmittedTeamScope(original, async () => assertOriginalMcpCredentialUse(f.db, use)))
        let waiting = false
        for (let i = 0; i < 30 && !waiting; i += 1) {
          const rows = await f.fixture.$queryRawUnsafe<Array<{ waiting: boolean }>>(`SELECT EXISTS(
            SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'
              AND query LIKE '%assert_original_mcp_credential_use%') AS waiting`)
          waiting = rows[0]?.waiting === true
          if (!waiting) await setTimeout(50)
        }
        assert.equal(waiting, true)
        let expired = false
        for (let i = 0; i < 100 && !expired; i += 1) {
          const rows = await f.fixture.$queryRawUnsafe<Array<{ expired: boolean }>>(`SELECT
            clock_timestamp()>lease_expires_at AS expired FROM security.job_claim_receipts
            WHERE id=$1::uuid AND organization_id=$2::uuid`, source.proof.receiptId, f.org.id)
          expired = rows[0]?.expired === true && Date.now() > Date.parse(source.job.leaseUntil)
          if (!expired) await setTimeout(50)
        }
        assert.equal(expired, true); await lock.query('COMMIT'); await pending
      } finally { await lock.query('ROLLBACK'); await lock.end(); await pending }
      assert.equal((await f.fixture.agentTrigger.findUniqueOrThrow({ where: { id: source.trigger.id } })).enabled, true)
      await source.settle()
    })
  } finally { await f.close() }
})
