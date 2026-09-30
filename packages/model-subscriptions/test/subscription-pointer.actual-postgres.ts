import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { disconnectControlPools, disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import { createWorkerDispatchRuntime, createWorkerTeamAuthorityRuntime, withTeamAuthority } from '@nessie/runtime'

import { createInMemorySubscriptionSecretStore, createSubscriptionVaultEraser, disconnectSubscription, linkSubscription,
  resolveSubscriptionCredential } from '../src/index.js'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; original credential producer coverage cannot skip.`)
  return value
}

test('real credential producers preserve private person and Team placement across awaits', { timeout: 120_000 }, async (t) => {
  const migration = new URL(required('MIGRATION_DATABASE_URL'))
  const runtime = new URL(required('DATABASE_URL'))
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.match(migration.pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
  assert.equal(runtime.pathname, migration.pathname)
  assert.ok(migration.username.startsWith(prefix) && runtime.username.startsWith(prefix))
  const fixture = new PrismaClient({ datasources: { db: { url: migration.toString() } }, log: [] })
  const db = getPrismaClient({ connectionLimit: 1 })
  const dispatch = await createWorkerDispatchRuntime({ workerInstanceId: randomUUID(),
    authorizeClaim: createWorkerTeamAuthorityRuntime({ uoaConfigured: false }).authorizeClaim })
  t.after(async () => {
    await dispatch.close()
    await Promise.all([fixture.$disconnect(), disconnectControlPools(), disconnectPrismaClient()])
  })
  // Exercise the real JWT/AUTH admission service without importing an API
  // application or its unrelated SDK graph into this focused package proof.
  const { issueSessionToken } = await import(new URL('../../../api/src/auth/session.ts', import.meta.url).href)
  const { createSessionTeamAdmission } = await import(
    new URL('../../../api/src/services/session-team-admission.ts', import.meta.url).href)
  const org = await fixture.organization.create({ data: { name: `Own vault ${randomUUID()}` } })
  const humans = await Promise.all([0, 1].map(() => fixture.user.create({ data: {
    email: `${randomUUID()}@vault-fixture.invalid`, displayName: 'Explicit local identity fixture',
  } })))
  const teams = await Promise.all(['A', 'B'].map((name) => fixture.team.create({ data: {
    name, organizationId: org.id,
  } })))
  await fixture.organizationMember.createMany({ data: humans.map((user) => ({
    organizationId: org.id, userId: user.id, role: 'owner',
  })) })
  await fixture.teamMember.createMany({ data: teams.flatMap((team) => humans.map((user) => ({
    teamId: team.id, userId: user.id, role: 'member',
  }))) })
  const secret = 'fixture-original-vault-session-secret'
  const admit = createSessionTeamAdmission(secret, { uoaConfigured: false })
  const sources: Array<{ token: string; sid: string }> = []
  for (const index of [0, 1, 2]) {
    const user = humans[index === 1 ? 1 : 0]!, team = teams[index === 2 ? 1 : 0]!
    const sid = randomUUID()
    await fixture.authSession.create({ data: { id: sid, userId: user.id,
      selectedOrganizationId: org.id, selectedTeamId: team.id } })
    const token = issueSessionToken({ org: org.id, proj: randomUUID(), team: team.id, sub: user.id, sg: '0', tv: 0,
      providerId: 'local-fixture', providerType: 'local-bootstrap', roles: ['owner'] }, secret, 300, sid).token
    await fixture.$executeRawUnsafe(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,
      principal_id,subject_version,organization_id,team_id,provider_id,evidence_digest,expires_at)
      VALUES($1::uuid,0,$2::uuid,0,$3::uuid,$4::uuid,'local-fixture',$5,now()+interval '1 hour')`,
    sid, user.id, org.id, team.id, createHash('sha256').update(token).digest('hex'))
    sources.push({ token, sid })
  }
  const run = async <T>(index: number, body: () => Promise<T>): Promise<T> =>
    withTeamAuthority((await admit(sources[index]!.token)).authority, async () => await body())
  const store = createInMemorySubscriptionSecretStore()
  const deps = { prisma: db, secretStore: store }
  const linked: string[] = []
  const link = (index: number, subscriptionId?: string) => run(index, () => linkSubscription(deps, {
    organizationId: org.id, userId: humans[index === 1 ? 1 : 0]!.id, providerKey: 'glm', subscriptionId,
    bundle: { accessToken: `private-fixture-token-${index}` }, identity: { providerAccountId: 'same-provider-account' },
  }))
    await t.test('same provider account creates independent links per person and selected Team', async () => {
      for (const index of [0, 1, 2]) {
        const result = await link(index)
        linked.push(result.subscription.id)
        const resolved = await run(index, () => resolveSubscriptionCredential(deps, {
          organizationId: org.id, subscriptionId: result.subscription.id,
        }))
        assert.equal(resolved.accessToken, `private-fixture-token-${index}`)
        assert.equal((await run(index, () => db.modelSubscriptionCredential.findMany())).length, 1)
      }
      assert.equal(new Set(linked).size, 3)
      for (const index of [1, 2]) await assert.rejects(run(index, () => resolveSubscriptionCredential(deps, {
        organizationId: org.id, subscriptionId: linked[0]!,
      })), { code: 'MODEL_SUBSCRIPTION_NOT_FOUND' })
    })
    await t.test('a vault response captured before relink cannot spend a replacement pointer', async () => {
      let entered!: () => void, resume!: () => void
      const started = new Promise<void>((resolve) => { entered = resolve })
      const held = new Promise<void>((resolve) => { resume = resolve })
      const secretStore = { ...store, read: async (name: string) => {
        const captured = await store.read(name)
        entered()
        await held
        return captured
      } }
      const pending = run(0, () => resolveSubscriptionCredential({ prisma: db, secretStore }, {
        organizationId: org.id, subscriptionId: linked[0]!,
      }))
      const refused = assert.rejects(pending, { code: 'MODEL_SUBSCRIPTION_CREDENTIAL_MISSING' })
      try {
        await started
        await link(0, linked[0])
      } finally { resume() }
      await refused
    })
    await t.test('held old erasure is harmless to a real concurrently reconnected UUID pointer', async () => {
      const old = await run(0, () => db.modelSubscriptionCredential.findUniqueOrThrow({
        where: { subscriptionId: linked[0]! },
      }))
      let entered!: () => void, resume!: () => void
      const started = new Promise<void>((resolve) => { entered = resolve })
      const held = new Promise<void>((resolve) => { resume = resolve })
      const secretStore = { ...store, remove: async (name: string) => {
        if (name === old.vaultSecretName) { entered(); await held }
        await store.remove(name)
      } }
      await run(0, () => disconnectSubscription({ prisma: db, secretStore }, {
        organizationId: org.id, userId: humans[0]!.id, subscriptionId: linked[0]!,
      }))
      const erase = createSubscriptionVaultEraser(dispatch, secretStore)
      const pending = dispatch.runTeamSweep('model_subscription_vault_erasure', erase)
      let replacement!: typeof old
      try {
        await Promise.race([started, pending.then(() => assert.fail('The captured original address was not claimed.'))])
        await link(0, linked[0])
        replacement = await run(0, () => db.modelSubscriptionCredential.findUniqueOrThrow({
          where: { subscriptionId: linked[0]! },
        }))
        assert.notEqual(replacement.id, old.id)
        assert.notEqual(replacement.vaultSecretName, old.vaultSecretName)
      } finally { resume() }
      await pending
      assert.equal((await store.read(replacement.vaultSecretName)).accessToken, 'private-fixture-token-0')
      assert.equal(await fixture.modelSubscriptionCredential.count({ where: { id: replacement.id } }), 1)
      const journal = await fixture.modelSubscriptionVaultTombstone.findFirstOrThrow({
        where: { credentialId: old.id, subscriptionId: linked[0]! },
      })
      assert.equal(journal.deletedAt, null)
      assert.ok(journal.lastErasedAt && journal.nextErasureAt)
    })
    await t.test('the real producer journals a held vault write and cannot publish after original expiry', async () => {
      let entered!: () => void, resume!: () => void
      const started = new Promise<void>((resolve) => { entered = resolve })
      const held = new Promise<void>((resolve) => { resume = resolve })
      let mintedName = ''
      const secretStore = { ...store, write: async (input: Parameters<typeof store.write>[0]) => {
        mintedName = input.name
        entered()
        await held
        await store.write(input)
      } }
      const pending = run(0, () => linkSubscription({ prisma: db, secretStore }, {
        organizationId: org.id, userId: humans[0]!.id, subscriptionId: linked[0]!, providerKey: 'glm',
        bundle: { accessToken: 'late-unpublished-fixture-token' }, identity: { providerAccountId: 'same-provider-account' },
      }))
      // The serving Prisma facade deliberately strips raw database metadata.
      const refused = assert.rejects(pending, {
        code: 'P2010', message: 'The scoped database operation was refused.',
      })
      await started
      try {
        const journal = await fixture.modelSubscriptionVaultTombstone.findFirstOrThrow({
          where: { subscriptionId: linked[0]!, vaultSecretName: mintedName },
        })
        assert.ok(journal.mintReservationId)
        assert.equal(journal.deletedAt, null)
        assert.equal(store.entries.has(mintedName), false)
        // Only this offline fixture may shorten its own pending deadline. The
        // runtime caller has no private-ledger access or cutoff input.
        await fixture.$executeRawUnsafe(`UPDATE security.subscription_credential_origins
          SET reservation_expires_at=clock_timestamp()+interval '300 milliseconds'
          WHERE reservation_id=$1::uuid AND subscription_id=$2::uuid`, journal.mintReservationId, linked[0]!)
        await fixture.$queryRaw`SELECT pg_sleep(0.4)::text`
        const expired = await fixture.$queryRawUnsafe<Array<{ expired: boolean }>>(
          `SELECT reservation_expires_at<clock_timestamp() AS expired
            FROM security.subscription_credential_origins WHERE reservation_id=$1::uuid`, journal.mintReservationId)
        assert.equal(expired[0]?.expired, true)
        const erase = createSubscriptionVaultEraser(dispatch, store)
        await dispatch.runTeamSweep('model_subscription_vault_erasure', erase)
      } finally { resume() }
      await refused
      assert.equal((await store.read(mintedName)).accessToken, 'late-unpublished-fixture-token')
      assert.equal(await fixture.modelSubscriptionCredential.count({ where: { vaultSecretName: mintedName } }), 0)
      const retained = await fixture.modelSubscriptionVaultTombstone.findFirstOrThrow({
        where: { subscriptionId: linked[0]!, vaultSecretName: mintedName },
      })
      assert.equal(retained.deletedAt, null)
      assert.ok(retained.lastErasedAt && retained.nextErasureAt)
    })
    await t.test('retiring the original SID denies even a person who remains a local owner in both Teams', async () => {
      await fixture.authSession.update({ where: { id: sources[0]!.sid }, data: { revokedAt: new Date() } })
      await assert.rejects(run(0, () => resolveSubscriptionCredential(deps, {
        organizationId: org.id, subscriptionId: linked[0]!,
      })), { code: 'AUTHORITY_REVOKED' })
    })
})
