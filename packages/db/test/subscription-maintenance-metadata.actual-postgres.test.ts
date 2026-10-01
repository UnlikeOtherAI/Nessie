import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import {
  createScopedPgPool,
} from '../src/index.js'
import { createBrowserTeardownFixture } from './helpers/browser-teardown-fixture.js'
import { createMaintenanceFixture, mintMaintenanceCredential } from './helpers/maintenance-fixture.js'

const required = (key: string): string => {
  const value = process.env[key]
  assert.ok(value, `${key} required; maintenance metadata proof cannot skip.`)
  return value
}

test('subscription retirement pins the original private credential and maintenance has scalar sources', async (t) => {
  const f = await createMaintenanceFixture()
  const { fixture, org, humans, teams, identity, scoped, db } = f
  const native = createScopedPgPool(required('DATABASE_URL'), { max: 1 })
  const subscriptions: string[] = [], credentials: string[] = [], names: string[] = []
  let tombstoneId = '', stateToken = ''
  const credentialData = (subscriptionId: string, id: string = randomUUID()) => {
    const name = `model-subscription-${subscriptionId}-${id}`
    return { id, subscriptionId, vaultSecretName: name, vaultReference: `vault://model-subscriptions/${name}` }
  }
  try {
    await t.test('temporary cards capture their posting run before parking and refuse a replacement run', async () => {
      const browser = await createBrowserTeardownFixture(f)
      const source = await browser.execute()
      const grant = await browser.capture(source, 60_000)
      const { run, thread } = source
      const { agent, channel } = browser.home
      let cardId = ''
      await source.job.scoped(async () => {
        const alternateRun = await db.run.create({ data: { agentId: agent.id, threadId: thread.id,
          principalUserId: humans[0]!.id } })
        const spec = { schemaVersion: 1, title: 'Private sign in', blocks: [{ type: 'text', markdown: 'Sign in' }],
          actions: [{ key: 'done', label: 'Done', style: 'primary', submits: true }] }
        const data = async () => {
          const message = await db.message.create({ data: { threadId: thread.id, agentId: agent.id,
            role: 'assistant', content: 'Own temporary card' } })
          return { organizationId: org.id, channelId: channel.id, threadId: thread.id, agentId: agent.id,
            runId: run.id, messageId: message.id, respondentUserIds: [humans[0]!.id], spec }
        }
        const regular = await db.agentCard.create({ data: { ...await data(), maintenanceMetadataCaptured: false,
          temporaryLoginGrantId: grant.id } })
        assert.equal(regular.maintenanceMetadataCaptured, true)
        assert.equal(regular.temporaryLoginGrantId, null)
        const login = { grantId: grant.id, mode: 'temporary', origins: grant.origins, service: 'Own service' }
        const card = await db.agentCard.create({ data: { ...await data(), browserLogin: login,
          maintenanceMetadataCaptured: false } })
        cardId = card.id
        assert.equal(card.waitRunId, null)
        assert.equal(card.maintenanceMetadataCaptured, true)
        assert.equal(card.temporaryLoginGrantId, grant.id)
        await db.agentCard.update({ where: { id: card.id }, data: { waitRunId: run.id } })
        await assert.rejects(db.agentCard.update({ where: { id: card.id }, data: { waitRunId: alternateRun.id } }))
        await assert.rejects(db.agentCard.update({ where: { id: card.id }, data: { runId: alternateRun.id } }))
        await assert.rejects(db.agentCard.create({ data: { ...await data(), runId: alternateRun.id,
          browserLogin: login } }))
        await assert.rejects(db.agentCard.create({ data: { ...await data(), browserLogin: {
          ...login, callerAuthority: true } } }))
        // The actual card producer captures the waiting run before parking.
        await db.run.update({ where: { id: run.id }, data: { status: 'waiting_input', executorToken: null } })
      })
      await source.job.settle()
      for (const proof of [1, 2]) await scoped(proof, async () => {
        assert.equal((await native.query('SELECT id FROM agent_cards WHERE id=$1::uuid', [cardId])).rowCount, 0)
      })
    })
    await t.test('original owners mint exact credential names and private flow state', async () => {
      for (const proof of [0, 1, 2]) await scoped(proof, async () => {
        const subscription = await db.modelSubscription.create({ data: { organizationId: org.id,
          userId: identity(proof).human.id, provider: 'kimi', providerAccountId: 'same provider account' } })
        const credential = await mintMaintenanceCredential(db, subscription.id)
        subscriptions.push(subscription.id); credentials.push(credential.id); names.push(credential.vaultSecretName)
        assert.equal(credential.teamId, identity(proof).team.id)
      })
      await scoped(0, async () => {
        stateToken = `flow-${randomUUID()}`
        await db.modelSubscriptionAuthState.create({ data: { token: stateToken, organizationId: org.id,
          userId: humans[0]!.id, provider: 'kimi', payload: { fixture: 'private provider state' },
          expiresAt: new Date(Date.now() + 60_000) } })
      })
    })
    await t.test('same-Team peer and sibling cannot read private subscriptions, pointers or state', async () => {
      for (const proof of [1, 2]) await scoped(proof, async () => {
        for (const [table, key, value] of [['model_subscriptions', 'id', subscriptions[0]],
          ['model_subscription_credentials', 'id', credentials[0]], ['model_subscription_auth_states', 'token', stateToken]]) {
          assert.equal((await native.query(`SELECT ${key} FROM ${table} WHERE ${key}::text=$1`, [value])).rowCount, 0)
          assert.equal((await native.query(`DELETE FROM ${table} WHERE ${key}::text=$1`, [value])).rowCount, 0)
        }
        await assert.rejects(db.modelSubscriptionCredential.create({ data: credentialData(subscriptions[0]!) }))
      })
      await scoped(0, async () => {
        await assert.rejects(native.query('SELECT credential_id FROM security.subscription_credential_origins'),
          { code: '42501' })
        await assert.rejects(db.modelSubscriptionCredential.update({ where: { id: credentials[0] },
          data: { vaultSecretName: names[1] } }))
      })
    })
    await t.test('retirement captures the actual pointer before its original removal', async () => {
      const data = { organizationId: org.id, userId: humans[0]!.id, subscriptionId: subscriptions[0],
        credentialId: credentials[0], vaultSecretName: names[0]! }
      await scoped(0, async () => {
        await assert.rejects(db.modelSubscriptionVaultTombstone.create({ data: {
          ...data, vaultSecretName: names[1]! } }))
        await assert.rejects(db.modelSubscriptionVaultTombstone.create({ data: {
          ...data, credentialId: credentials[1] } }))
        const retired = await db.$transaction(async (tx) => {
          const row = await tx.modelSubscriptionVaultTombstone.create({ data: { ...data, retirementCaptured: false } })
          await tx.modelSubscriptionCredential.delete({ where: { id: credentials[0] } })
          await tx.modelSubscription.update({ where: { id: subscriptions[0] }, data: { status: 'disconnected' } })
          return row
        })
        tombstoneId = retired.id
        assert.equal(retired.retirementCaptured, true)
        assert.equal(retired.credentialId, credentials[0])
        await assert.rejects(db.modelSubscriptionVaultTombstone.update({ where: { id: retired.id },
          data: { credentialId: credentials[1] } }))
      })
      for (const proof of [1, 2]) await scoped(proof, async () => {
        assert.equal(await db.modelSubscriptionVaultTombstone.findUnique({ where: { id: tombstoneId } }), null)
      })
    })
    await t.test('reconnect has a distinct pointer and no retired credential ID can be reused', async () => {
      await scoped(0, async () => {
        const reconnected = await mintMaintenanceCredential(db, subscriptions[0]!)
        assert.notEqual(reconnected.id, credentials[0])
        assert.notEqual(reconnected.vaultSecretName, names[0])
        assert.equal((await db.modelSubscriptionVaultTombstone.findUniqueOrThrow({ where: { id: tombstoneId } }))
          .vaultSecretName, names[0])
      })
      for (const proof of [0, 2]) await scoped(proof, async () => {
        const target = await db.modelSubscription.create({ data: { organizationId: org.id,
          userId: identity(proof).human.id, provider: 'kimi', providerAccountId: randomUUID() } })
        await assert.rejects(db.modelSubscriptionCredential.create({ data: credentialData(target.id, credentials[0]) }))
      })
    })
    await t.test('legacy pointers and retirement names have no publication or erasure authority', async () => {
      const subscription = await fixture.modelSubscription.create({ data: { organizationId: org.id,
        teamId: teams[0]!.id, userId: humans[0]!.id, provider: 'kimi', providerAccountId: randomUUID(),
        isolationState: 'active' } })
      const credential = await fixture.modelSubscriptionCredential.create({ data: { ...credentialData(subscription.id),
        organizationId: org.id, teamId: teams[0]!.id, isolationState: 'active' } })
      const historical = await fixture.modelSubscriptionVaultTombstone.create({ data: { organizationId: org.id,
        teamId: teams[0]!.id, userId: humans[0]!.id, vaultSecretName: credential.vaultSecretName,
        isolationState: 'active' } })
      await scoped(0, async () => {
        assert.equal(await db.modelSubscriptionCredential.findUnique({ where: { id: credential.id } }), null)
        assert.equal(await db.modelSubscriptionVaultTombstone.findUnique({ where: { id: historical.id } }), null)
      })
    })
  } finally {
    await native.end(); await f.close()
  }
})
