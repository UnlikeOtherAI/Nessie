import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from 'pg'
import { createMaintenanceFixture, preparePrivateMaintenanceHome,
  mintMaintenanceCredential } from './helpers/maintenance-fixture.js'

test('original maintenance receipts erase only exact retired storage and preserve private workflow content', async (t) => {
  const f = await createMaintenanceFixture()
  try {
    await t.test('control logins cannot query private content, pointers or private maintenance receipts', async () => {
      for (const sql of ['SELECT staging_ciphertext FROM comms_customer_import_batches',
        'SELECT vault_secret_name FROM model_subscription_credentials',
        'SELECT output FROM workflow_step_runs', 'SELECT nonce_digest FROM security.sweep_claim_receipts',
        'SELECT credential_id FROM security.subscription_credential_origins']) {
        await assert.rejects(f.native.query(sql), { code: '42501' })
      }
    })
    await t.test('expired staging is wiped without reading ciphertext or changing a source pin', async () => {
      const batch = await f.scoped(0, async () => {
        const secret = await f.db.mcpOAuthSecret.create({ data: { ref: `fixture_${randomUUID()}`,
          ciphertext: 'private fixture', iv: 'private iv', authTag: 'private tag' } })
        const authority = await f.db.commsCrmAuthority.create({ data: { organizationId: f.org.id,
          teamId: f.teams[0]!.id, provider: 'deepcrm', connectionRef: secret.ref } })
        return f.db.commsCustomerImportBatch.create({ data: { organizationId: f.org.id, teamId: f.teams[0]!.id,
          ownerSubject: f.humans[0]!.id, authorityId: authority.id, authorityUpdatedAt: authority.updatedAt,
          provider: 'deepcrm', sourceHash: 'a'.repeat(64), stagingCiphertext: 'PRIVATE STAGING BYTES',
          source: { kind: 'upload', filename: 'owned.csv', hash: 'a'.repeat(64), pageId: null, versionId: null,
            savedAt: null, native: false }, expiresAt: new Date(Date.now() - 10_000),
          leaseToken: randomUUID(), leaseUntil: new Date(Date.now() - 1_000) } })
      })
      const c = await f.claim('import_staging_expiry', batch.id)
      await assert.rejects(f.broker.reduceImportStagingExpiry(await c.cap(), {
        ...c.proof, teamId: f.teams[1]!.id,
      }))
      await assert.rejects(f.broker.reduceApprovalExpiry(await c.cap(), { ...c.proof }))
      assert.deepEqual(await f.broker.reduceImportStagingExpiry(await c.cap(), { ...c.proof }), { changed: true })
      const erased = await f.scoped(0, () => f.db.commsCustomerImportBatch.findUniqueOrThrow({ where: {
        id: batch.id,
      } }))
      assert.equal(erased.stagingCiphertext, null)
      assert.equal(erased.stagingPresent, false)
      assert.equal(erased.leaseToken, null)
      assert.equal(erased.leaseUntil, null)
      assert.equal(erased.state, 'expired')
      assert.deepEqual(erased.source, batch.source)
      assert.equal(erased.ownerSubject, batch.ownerSubject)
      await assert.rejects(f.broker.reduceImportStagingExpiry(await c.cap(), { ...c.proof }))
      for (const proof of [1, 2]) await f.scoped(proof, async () => {
        assert.equal(await f.db.commsCustomerImportBatch.findUnique({ where: { id: batch.id } }), null)
      })
    })
    await t.test('retirement read and completion stay pinned across reconnect and require the original read receipt', async () => {
      const original = await f.scoped(0, async () => {
        const subscription = await f.db.modelSubscription.create({ data: { organizationId: f.org.id,
          userId: f.humans[0]!.id, provider: 'kimi', providerAccountId: randomUUID() } })
        const credential = await mintMaintenanceCredential(f.db, subscription.id)
        const credentialId = credential.id, handle = credential.vaultSecretName
        const tombstone = await f.db.modelSubscriptionVaultTombstone.create({ data: { organizationId: f.org.id,
          userId: f.humans[0]!.id, subscriptionId: subscription.id, credentialId, vaultSecretName: handle } })
        return { subscription, credentialId, tombstone, handle }
      })
      const live = await f.claim('model_subscription_vault_erasure', original.tombstone.id)
      assert.equal(await f.broker.readVaultTombstoneErasure(await live.cap(), { ...live.proof }), null)
      await assert.rejects(f.broker.completeVaultTombstoneErasure(await live.cap(), {
        ...live.proof, outcome: 'deleted',
      }))
      assert.equal(await live.settle(), true)
      await f.scoped(0, () => f.db.modelSubscriptionCredential.delete({ where: { id: original.credentialId } }))
      const c = await f.claim('model_subscription_vault_erasure', original.tombstone.id)
      await assert.rejects(f.broker.completeVaultTombstoneErasure(await c.cap(), { ...c.proof, outcome: 'deleted' }))
      assert.deepEqual(await f.broker.readVaultTombstoneErasure(await c.cap(), { ...c.proof }), {
        vaultSecretName: original.handle,
      })
      const replacement = await f.scoped(0, async () => mintMaintenanceCredential(f.db, original.subscription.id))
      assert.notEqual(replacement.vaultSecretName, original.handle)
      await assert.rejects(f.broker.completeVaultTombstoneErasure(await c.cap(), {
        ...c.proof, outcome: 'deleted', vaultSecretName: replacement.vaultSecretName,
      }))
      assert.deepEqual(await f.broker.completeVaultTombstoneErasure(await c.cap(), { ...c.proof, outcome: 'deleted' }),
        { completed: true })
      await f.scoped(0, async () => {
        const erased = await f.db.modelSubscriptionVaultTombstone.findUniqueOrThrow({ where: {
          id: original.tombstone.id,
        } })
        assert.equal(erased.deletedAt, null)
        assert.ok(erased.lastErasedAt)
        assert.ok(erased.nextErasureAt)
        assert.equal(erased.nextErasureAt.getTime()-erased.lastErasedAt.getTime(), 600_000)
        assert.equal((await f.db.modelSubscriptionCredential.findUniqueOrThrow({ where: { id: replacement.id } }))
          .vaultSecretName, replacement.vaultSecretName)
      })
      await assert.rejects(f.broker.completeVaultTombstoneErasure(await c.cap(), { ...c.proof, outcome: 'deleted' }))
    })
    await t.test('deferred vault erasure accepts only the fixed outcome and cannot complete after revision replacement', async () => {
      const tombstone = await f.scoped(0, async () => {
        const subscription = await f.db.modelSubscription.create({ data: { organizationId: f.org.id,
          userId: f.humans[0]!.id, provider: 'kimi', providerAccountId: randomUUID() } })
        const credential = await mintMaintenanceCredential(f.db, subscription.id)
        const id = credential.id, handle = credential.vaultSecretName
        const row = await f.db.modelSubscriptionVaultTombstone.create({ data: { organizationId: f.org.id,
          userId: f.humans[0]!.id, subscriptionId: subscription.id, credentialId: id, vaultSecretName: handle } })
        await f.db.modelSubscriptionCredential.delete({ where: { id } })
        return row
      })
      const c = await f.claim('model_subscription_vault_erasure', tombstone.id)
      await f.broker.readVaultTombstoneErasure(await c.cap(), { ...c.proof })
      await assert.rejects(f.broker.completeVaultTombstoneErasure(await c.cap(), { ...c.proof, outcome: 'caller error' }))
      assert.deepEqual(await f.broker.completeVaultTombstoneErasure(await c.cap(), { ...c.proof, outcome: 'deferred' }),
        { completed: false })
      const deferred = await f.scoped(0, () => f.db.modelSubscriptionVaultTombstone.findUniqueOrThrow({ where: {
        id: tombstone.id,
      } }))
      assert.equal(deferred.attempts, 1)
      assert.equal(deferred.lastError, 'Vault erasure deferred')
      assert.equal(deferred.deletedAt, null)
      assert.equal(deferred.lastErasedAt, null)
      assert.ok(deferred.nextErasureAt)
      await assert.rejects(f.claim('model_subscription_vault_erasure', tombstone.id))
      await f.fixture.modelSubscriptionVaultTombstone.update({ where: { id: tombstone.id },
        data: { nextErasureAt: new Date(Date.now()-1_000) } })
      const newer = await f.claim('model_subscription_vault_erasure', tombstone.id)
      await f.broker.readVaultTombstoneErasure(await newer.cap(), { ...newer.proof })
      await assert.rejects(f.scoped(0, () => f.db.modelSubscriptionVaultTombstone.update({ where: { id: tombstone.id },
        data: { attempts: { increment: 1 } } })))
      await f.fixture.modelSubscriptionVaultTombstone.update({ where: { id: tombstone.id },
        data: { attempts: { increment: 1 } } })
      await assert.rejects(f.broker.completeVaultTombstoneErasure(await newer.cap(), { ...newer.proof, outcome: 'deleted' }))
    })
    await t.test('expired workflow terminalization preserves every private output and unrelated sibling run', async () => {
      const home = await preparePrivateMaintenanceHome(f, 0)
      const seeded = await f.scoped(0, async () => {
        const template = await f.db.workflowTemplate.create({ data: { organizationId: f.org.id, name: 'Own workflow',
          graphJson: { private: 'original graph' }, createdByActorType: 'user', createdByActorId: f.humans[0]!.id } })
        const installation = await f.db.workflowInstallation.create({ data: { organizationId: f.org.id,
          projectId: home.project.id, channelId: home.channel.id, workflowTemplateId: template.id,
          workflowTemplateVersion: template.version, createdByActorType: 'user',
          createdByActorId: f.humans[0]!.id } })
        const run = await f.db.workflowRun.create({ data: { organizationId: f.org.id, installationId: installation.id,
          status: 'running', input: { private: 'original input' }, graphSnapshot: { private: 'original graph' },
          output: { private: 'original output' }, originChannelId: home.channel.id, originThreadId: home.thread.id,
          startedByActorType: 'user', startedByActorId: f.humans[0]!.id } })
        const unrelated = await f.db.workflowRun.create({ data: { organizationId: f.org.id,
          installationId: installation.id, status: 'running', startedByActorType: 'user',
          startedByActorId: f.humans[0]!.id, originChannelId: home.channel.id, originThreadId: home.thread.id,
          input: { private: 'another original input' }, output: { private: 'another original output' } } })
        const step = await f.db.workflowStepRun.create({ data: { workflowRunId: run.id, stepKey: 'expired',
          stepType: 'agent', title: 'Private step title', sequence: 0, status: 'running',
          leaseExpiresAt: new Date(Date.now() - 10_000), output: { private: 'private partial output' } } })
        const waiting = await f.db.workflowStepRun.create({ data: { workflowRunId: run.id,
          stepKey: 'waiting',
          stepType: 'agent', title: 'Private pending title', sequence: 1, status: 'pending', output: { private: 'retained' } } })
        return { run, step, waiting, unrelated }
      })
      const c = await f.claim('workflow_step_reap', seeded.step.id)
      assert.deepEqual(await f.broker.reduceWorkflowStepExpiry(await c.cap(), { ...c.proof }), {
        changed: true, workflowRunId: seeded.run.id, stepRunId: seeded.step.id, runFailed: true,
      })
      await f.scoped(0, async () => {
        const run = await f.db.workflowRun.findUniqueOrThrow({ where: { id: seeded.run.id } })
        const step = await f.db.workflowStepRun.findUniqueOrThrow({ where: { id: seeded.step.id } })
        const waiting = await f.db.workflowStepRun.findUniqueOrThrow({ where: { id: seeded.waiting.id } })
        assert.equal(run.status, 'failed')
        assert.deepEqual(run.output, seeded.run.output)
        assert.deepEqual(run.graphSnapshot, seeded.run.graphSnapshot)
        assert.deepEqual(run.input, seeded.run.input)
        assert.equal(step.status, 'failed')
        assert.equal(step.leaseOwnerId, null)
        assert.equal(step.leaseExpiresAt, null)
        assert.deepEqual(step.output, seeded.step.output)
        assert.equal(waiting.status, 'skipped')
        assert.deepEqual(waiting.output, seeded.waiting.output)
        assert.deepEqual(await f.db.workflowRun.findUniqueOrThrow({ where: {
          id: seeded.unrelated.id,
        } }), seeded.unrelated)
      })
      for (const proof of [1, 2]) await f.scoped(proof, async () => {
        assert.equal(await f.db.workflowRun.findUnique({ where: { id: seeded.run.id } }), null)
        assert.equal(await f.db.workflowStepRun.findUnique({ where: { id: seeded.step.id } }), null)
      })
    })
    await t.test('a naturally expired original lease cannot erase bytes after waiting on the source lock', async () => {
      const batch = await f.scoped(0, async () => {
        const authority = await f.db.commsCrmAuthority.findFirstOrThrow({ where: {
          organizationId: f.org.id, teamId: f.teams[0]!.id, provider: 'deepcrm',
        } })
        return f.db.commsCustomerImportBatch.create({ data: { organizationId: f.org.id, teamId: f.teams[0]!.id,
          ownerSubject: f.humans[0]!.id, authorityId: authority.id, authorityUpdatedAt: authority.updatedAt,
          provider: 'deepcrm', sourceHash: 'f'.repeat(64), stagingCiphertext: 'PRIVATE HELD SOURCE BYTES',
          source: { kind: 'upload', filename: 'held.csv', hash: 'f'.repeat(64), pageId: null, versionId: null,
            savedAt: null, native: false }, expiresAt: new Date(Date.now() - 10_000) } })
      })
      const c = await f.claim('import_staging_expiry', batch.id, 3)
      const blocker = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
      await blocker.connect()
      try {
        await blocker.query('BEGIN')
        await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,2300))', [
          `nessie.parent.metadata.v1:${f.org.id}:${f.teams[0]!.id}`,
        ])
        const refused = assert.rejects(f.broker.reduceImportStagingExpiry(await c.cap(), { ...c.proof }), {
          code: '42501',
        })
        await new Promise((resolve) => setTimeout(resolve, 100))
        const state = await f.fixture.$queryRawUnsafe<{ waiting: boolean }[]>(`SELECT EXISTS(
          SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event='advisory'
           AND query LIKE 'SELECT security.dispatch_reduce_import_staging_expiry%') AS waiting`)
        assert.equal(state[0]?.waiting, true)
        await new Promise((resolve) => setTimeout(resolve, 3200))
        await blocker.query('COMMIT')
        await refused
      } finally { await blocker.query('ROLLBACK'); await blocker.end() }
      const current = await f.scoped(0, () => f.db.commsCustomerImportBatch.findUniqueOrThrow({ where: {
        id: batch.id,
      } }))
      assert.equal(current.stagingCiphertext, batch.stagingCiphertext)
      assert.equal(current.stagingPresent, true)
      assert.equal(current.state, batch.state)
    })
  } finally { await f.close() }
})
