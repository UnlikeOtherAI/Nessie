import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from 'pg'
import { createTeamScopeAdmitter, publishModelSubscriptionCredentialMint, reserveModelSubscriptionCredentialMint,
  withAdmittedTeamScope, type ModelSubscriptionCredentialMint } from '../src/index.js'
import { createMaintenanceFixture } from './helpers/maintenance-fixture.js'

test('durable original mint intents recover interrupted vault publication without guessing an address', async (t) => {
  const f = await createMaintenanceFixture()
  const subscription = await f.scoped(0, async () => f.db.modelSubscription.create({ data: {
    organizationId: f.org.id, userId: f.humans[0]!.id, provider: 'kimi', providerAccountId: randomUUID(),
    status: 'disconnected',
  } }))
  const original = (body: () => Promise<unknown>) => f.scoped(0, body)
  const reserve = (expectedEpoch: number) => f.scoped(0, async () => reserveModelSubscriptionCredentialMint(f.db,
    { subscriptionId: subscription.id, expectedEpoch }))
  const publish = (mint: ModelSubscriptionCredentialMint) => f.scoped(0, async () => f.db.$transaction(async (tx) =>
    publishModelSubscriptionCredentialMint(tx, { reservationId: mint.reservationId, expiresAt: null })))
  const journal = async (mint: ModelSubscriptionCredentialMint) =>
    f.fixture.modelSubscriptionVaultTombstone.findFirstOrThrow({
      where: { organizationId: f.org.id, mintReservationId: mint.reservationId },
    })
  const origin = async (mint: ModelSubscriptionCredentialMint) => {
    const rows = await f.fixture.$queryRawUnsafe<Array<{ reservation_state: string; authority_ref: string;
      authority_fence: string; prior_credential_id: string | null; prior_vault_secret_name: string | null;
      prior_vault_reference: string | null; expected_epoch: number }>>(`SELECT reservation_state,authority_ref,
      authority_fence,prior_credential_id,prior_vault_secret_name,prior_vault_reference,expected_epoch
      FROM security.subscription_credential_origins WHERE reservation_id=$1::uuid AND organization_id=$2::uuid`,
    mint.reservationId, f.org.id)
    assert.equal(rows.length, 1)
    return rows[0]!
  }
  let first: ModelSubscriptionCredentialMint, second: ModelSubscriptionCredentialMint
  let epoch = subscription.credentialEpoch
  try {
    await t.test('the fixed allocator journals exact original human, generation, epoch and database-minted address', async () => {
      first = await reserve(epoch)
      assert.equal(first.vaultSecretName, `model-subscription-${subscription.id}-${first.credentialId}`)
      assert.equal(first.vaultReference, `vault://model-subscriptions/${first.vaultSecretName}`)
      assert.ok(first.reservationExpiresAt.getTime() > Date.now()+290_000)
      assert.ok(first.reservationExpiresAt.getTime() <= Date.now()+300_000)
      const stored = await journal(first), captured = await origin(first)
      assert.equal(stored.retirementCaptured, true)
      assert.equal(stored.credentialId, first.credentialId)
      assert.equal(stored.vaultSecretName, first.vaultSecretName)
      assert.equal(stored.teamId, f.teams[0]!.id)
      assert.equal(stored.userId, f.humans[0]!.id)
      assert.equal(captured.authority_ref, f.sessions[0]!.id)
      assert.equal(captured.authority_fence, '0')
      assert.equal(captured.expected_epoch, epoch)
      assert.equal(captured.reservation_state, 'reserved')
      assert.equal(captured.prior_credential_id, null)
      await assert.rejects(f.native.query('SELECT reservation_id FROM security.subscription_credential_origins'),
        { code: '42501' })
      await assert.rejects(f.claim('model_subscription_vault_erasure', stored.id))
      await original(async () => {
        await assert.rejects(f.db.modelSubscriptionVaultTombstone.delete({ where: { id: stored.id } }))
        await assert.rejects(f.db.modelSubscriptionVaultTombstone.update({ where: { id: stored.id },
          data: { mintReservationId: randomUUID() } }))
        await assert.rejects(f.db.modelSubscriptionCredential.create({ data: { id: first.credentialId,
          subscriptionId: subscription.id, vaultSecretName: first.vaultSecretName,
          vaultReference: first.vaultReference } }))
      })
    })
    await t.test('another person, sibling Team and another session for the same person cannot publish the intent', async () => {
      for (const proof of [1, 2]) await assert.rejects(f.scoped(proof, async () =>
        publishModelSubscriptionCredentialMint(f.db, { reservationId: first.reservationId, expiresAt: null })))
      const session = await f.fixture.authSession.create({ data: { id: randomUUID(), userId: f.humans[0]!.id,
        selectedOrganizationId: f.org.id, selectedTeamId: f.teams[0]!.id } })
      await f.fixture.$executeRawUnsafe(`INSERT INTO security.session_authority_bindings
        (session_id,scope_generation,principal_id,subject_version,organization_id,team_id,provider_id,evidence_digest,expires_at)
        VALUES($1::uuid,0,$2::uuid,0,$3::uuid,$4::uuid,'local-fixture',$5,now()+interval '1 hour')`,
      session.id, f.humans[0]!.id, f.org.id, f.teams[0]!.id, 'a'.repeat(64))
      const admitted = await createTeamScopeAdmitter({ verify: async () => ({ organizationId: f.org.id,
        teamId: f.teams[0]!.id, principalKind: 'user', principalId: f.humans[0]!.id, subjectVersion: '0',
        authorityKind: 'human_session', authorityRef: session.id, authorityFence: '0',
        externalOrganizationId: null, externalTeamId: null, expiresAt: Date.now()+30_000 }) }).admit(null)
      await assert.rejects(withAdmittedTeamScope(admitted, async () => publishModelSubscriptionCredentialMint(f.db,
        { reservationId: first.reservationId, expiresAt: null })))
      assert.equal((await origin(first)).reservation_state, 'reserved')
      await assert.rejects(reserve(epoch+1))
    })
    await t.test('the original publication consumes only its journal and atomically increments the captured epoch', async () => {
      const published = await publish(first)
      epoch = published.credentialEpoch
      assert.equal(epoch, subscription.credentialEpoch+1)
      assert.equal(published.credentialId, first.credentialId)
      assert.equal(published.vaultSecretName, first.vaultSecretName)
      assert.equal((await origin(first)).reservation_state, 'published')
      assert.equal(await f.fixture.modelSubscriptionVaultTombstone.findFirst({ where: {
        organizationId: f.org.id, mintReservationId: first.reservationId } }), null)
      await assert.rejects(publish(first))
      for (const proof of [1, 2]) await f.scoped(proof, async () => {
        assert.equal(await f.db.modelSubscriptionCredential.findUnique({ where: { id: first.credentialId } }), null)
      })
      await original(async () => assert.equal((await f.db.modelSubscription.findUniqueOrThrow({
        where: { id: subscription.id } })).credentialEpoch, epoch))
    })
    await t.test('relink pins and retires the actual old pointer while reserving a distinct address', async () => {
      second = await reserve(epoch)
      assert.notEqual(second.credentialId, first.credentialId)
      assert.notEqual(second.vaultSecretName, first.vaultSecretName)
      const captured = await origin(second)
      assert.equal(captured.prior_credential_id, first.credentialId)
      assert.equal(captured.prior_vault_secret_name, first.vaultSecretName)
      assert.equal(captured.prior_vault_reference, first.vaultReference)
      const vault = new Map([[first.vaultSecretName, 'ORIGINAL FIXTURE'], [second.vaultSecretName, 'RELINKED FIXTURE']])
      let releaseRefresh!: () => void
      const heldRefresh = new Promise<void>((resolve) => { releaseRefresh = resolve }).then(() => {
        vault.set(first.vaultSecretName, 'LATE ORIGINAL REFRESH FIXTURE')
      })
      epoch = (await publish(second)).credentialEpoch
      assert.equal((await origin(first)).reservation_state, 'retired')
      const old = await f.fixture.modelSubscriptionVaultTombstone.findFirstOrThrow({ where: {
        organizationId: f.org.id, credentialId: first.credentialId } })
      const receipt = await f.claim('model_subscription_vault_erasure', old.id)
      assert.deepEqual(await f.broker.readVaultTombstoneErasure(await receipt.cap(), receipt.proof),
        { vaultSecretName: first.vaultSecretName })
      vault.delete(first.vaultSecretName)
      assert.deepEqual(await f.broker.completeVaultTombstoneErasure(await receipt.cap(), {
        ...receipt.proof, outcome: 'deleted' }), { completed: true })
      const erased = await f.fixture.modelSubscriptionVaultTombstone.findUniqueOrThrow({ where: { id: old.id } })
      assert.equal(erased.deletedAt, null)
      assert.ok(erased.lastErasedAt)
      assert.equal(erased.nextErasureAt!.getTime()-erased.lastErasedAt.getTime(), 600_000)
      releaseRefresh(); await heldRefresh
      assert.equal(vault.has(first.vaultSecretName), true)
      await assert.rejects(f.claim('model_subscription_vault_erasure', old.id))
      await f.fixture.modelSubscriptionVaultTombstone.update({ where: { id: old.id },
        data: { nextErasureAt: new Date(Date.now()-1_000) } })
      const repeated = await f.claim('model_subscription_vault_erasure', old.id)
      assert.deepEqual(await f.broker.readVaultTombstoneErasure(await repeated.cap(), repeated.proof),
        { vaultSecretName: first.vaultSecretName })
      vault.delete(first.vaultSecretName)
      assert.deepEqual(await f.broker.completeVaultTombstoneErasure(await repeated.cap(), {
        ...repeated.proof, outcome: 'deleted' }), { completed: true })
      assert.equal(vault.has(first.vaultSecretName), false)
      assert.equal(vault.has(second.vaultSecretName), true)
      await original(async () => assert.equal((await f.db.modelSubscriptionCredential.findUniqueOrThrow({
        where: { subscriptionId: subscription.id } })).id, second.credentialId))
    })
    await t.test('a mint that expires naturally behind its subscription lock cannot publish after the wait', async () => {
      const pending = await reserve(epoch)
      const blocker = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
      await blocker.connect()
      try {
        await blocker.query('BEGIN')
        await blocker.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`nessie:model-subscription:${subscription.id}`])
        await f.fixture.$executeRawUnsafe(`UPDATE security.subscription_credential_origins
          SET reservation_expires_at=clock_timestamp()+interval '1 second'
          WHERE reservation_id=$1::uuid AND organization_id=$2::uuid`, pending.reservationId, f.org.id)
        const attempt = publish(pending)
        const rejected = assert.rejects(attempt)
        await new Promise((resolve) => setTimeout(resolve, 1300))
        const waiting = await f.fixture.$queryRawUnsafe<Array<{ waiting: boolean }>>(`SELECT EXISTS(
          SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event='advisory'
          AND query LIKE '%publish_model_subscription_credential_mint%') AS waiting`)
        assert.equal(waiting[0]?.waiting, true)
        await blocker.query('COMMIT')
        await rejected
      } finally { await blocker.query('ROLLBACK'); await blocker.end() }
      const stored = await journal(pending)
      assert.equal((await origin(pending)).reservation_state, 'reserved')
      const receipt = await f.claim('model_subscription_vault_erasure', stored.id)
      assert.deepEqual(await f.broker.readVaultTombstoneErasure(await receipt.cap(), receipt.proof),
        { vaultSecretName: pending.vaultSecretName })
      assert.equal((await origin(pending)).reservation_state, 'retired')
      await assert.rejects(publish(pending))
      assert.deepEqual(await f.broker.completeVaultTombstoneErasure(await receipt.cap(), {
        ...receipt.proof, outcome: 'deleted' }), { completed: true })
      await original(async () => assert.equal((await f.db.modelSubscriptionCredential.findUniqueOrThrow({
        where: { subscriptionId: subscription.id } })).id, second.credentialId))
    })
    await t.test('a late original write is rediscovered at its permanently retired address after cooldown', async () => {
      const pending = await reserve(epoch)
      const vault = new Map<string, string>()
      let releaseWrite!: () => void
      const delayedWrite = new Promise<void>((resolve) => { releaseWrite = resolve }).then(() => {
        vault.set(pending.vaultSecretName, 'DELAYED ORIGINAL FIXTURE BYTES')
      })
      await f.fixture.$executeRawUnsafe(`UPDATE security.subscription_credential_origins
        SET reservation_expires_at=clock_timestamp()-interval '1 second'
        WHERE reservation_id=$1::uuid AND organization_id=$2::uuid`, pending.reservationId, f.org.id)
      const stored = await journal(pending), receipt = await f.claim('model_subscription_vault_erasure', stored.id)
      const handle = await f.broker.readVaultTombstoneErasure(await receipt.cap(), receipt.proof)
      assert.deepEqual(handle, { vaultSecretName: pending.vaultSecretName })
      vault.delete(pending.vaultSecretName)
      assert.deepEqual(await f.broker.completeVaultTombstoneErasure(await receipt.cap(), {
        ...receipt.proof, outcome: 'deleted' }), { completed: true })
      releaseWrite(); await delayedWrite
      assert.equal(vault.has(pending.vaultSecretName), true)
      assert.equal((await journal(pending)).deletedAt, null)
      await assert.rejects(publish(pending))
      await assert.rejects(f.claim('model_subscription_vault_erasure', stored.id))
      await original(async () => assert.rejects(f.db.modelSubscriptionVaultTombstone.update({ where: { id: stored.id },
        data: { nextErasureAt: null } })))
      // Only this isolated fixture moves its captured cooldown. Serving callers cannot.
      await f.fixture.modelSubscriptionVaultTombstone.update({ where: { id: stored.id },
        data: { nextErasureAt: new Date(Date.now()-1_000) } })
      const next = await f.claim('model_subscription_vault_erasure', stored.id)
      assert.deepEqual(await f.broker.readVaultTombstoneErasure(await next.cap(), next.proof), handle)
      vault.delete(pending.vaultSecretName)
      assert.deepEqual(await f.broker.completeVaultTombstoneErasure(await next.cap(), {
        ...next.proof, outcome: 'deleted' }), { completed: true })
      assert.equal(vault.has(pending.vaultSecretName), false)
      assert.equal((await journal(pending)).attempts, 2)
      assert.equal((await journal(pending)).deletedAt, null)
      assert.equal((await origin(pending)).reservation_state, 'retired')
      await original(async () => assert.equal((await f.db.modelSubscriptionCredential.findUniqueOrThrow({
        where: { subscriptionId: subscription.id } })).id, second.credentialId))
    })
    await t.test('erasure waiting behind that same lock cannot retire a reservation after its sweep expires', async () => {
      const pending = await reserve(epoch)
      await f.fixture.$executeRawUnsafe(`UPDATE security.subscription_credential_origins
        SET reservation_expires_at=clock_timestamp()-interval '1 second'
        WHERE reservation_id=$1::uuid AND organization_id=$2::uuid`, pending.reservationId, f.org.id)
      const stored = await journal(pending), receipt = await f.claim('model_subscription_vault_erasure', stored.id, 3)
      const blocker = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
      await blocker.connect()
      try {
        await blocker.query('BEGIN')
        await blocker.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`nessie:model-subscription:${subscription.id}`])
        const attempt = f.broker.readVaultTombstoneErasure(await receipt.cap(), receipt.proof)
        const rejected = assert.rejects(attempt)
        await new Promise((resolve) => setTimeout(resolve, 500))
        const waiting = await f.fixture.$queryRawUnsafe<Array<{ waiting: boolean }>>(`SELECT EXISTS(
          SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event='advisory'
          AND query LIKE '%dispatch_read_vault_tombstone_erasure%') AS waiting`)
        assert.equal(waiting[0]?.waiting, true)
        await new Promise((resolve) => setTimeout(resolve, 2800))
        await blocker.query('COMMIT')
        await rejected
      } finally { await blocker.query('ROLLBACK'); await blocker.end() }
      assert.equal((await origin(pending)).reservation_state, 'reserved')
      assert.equal((await journal(pending)).deletedAt, null)
    })
    await t.test('a revoked original human cannot publish a previously reserved address', async () => {
      const pending = await reserve(epoch)
      await f.fixture.authSession.update({ where: { id: f.sessions[0]!.id }, data: { revokedAt: new Date() } })
      await assert.rejects(publish(pending))
      assert.equal((await origin(pending)).reservation_state, 'reserved')
      assert.equal((await journal(pending)).deletedAt, null)
    })
  } finally { await f.close() }
})
