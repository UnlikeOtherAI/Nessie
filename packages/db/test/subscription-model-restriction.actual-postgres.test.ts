import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createScopedPgPool } from '../src/index.js'
import { createMaintenanceFixture, mintMaintenanceCredential } from './helpers/maintenance-fixture.js'

test('model denials inherit the original private subscription and current credential epoch', async (t) => {
  const f = await createMaintenanceFixture()
  const native = createScopedPgPool(process.env.DATABASE_URL!, { max: 1 })
  let subscriptionId = '', epoch = 0
  const model = `provider-opaque/${randomUUID()}`
  try {
    await t.test('the real owner records and upserts a provider model in its private epoch', async () => {
      await f.scoped(0, async () => {
        const subscription = await f.db.modelSubscription.create({ data: { organizationId: f.org.id,
          userId: f.humans[0]!.id, provider: 'kimi', providerAccountId: randomUUID(), accountLabel: 'Own model account' } })
        subscriptionId = subscription.id
        await mintMaintenanceCredential(f.db, subscriptionId)
        epoch = (await f.db.modelSubscription.findUniqueOrThrow({ where: { id: subscriptionId } })).credentialEpoch
        const row = await f.db.modelSubscriptionModelRestriction.upsert({ where: {
          subscriptionId_epoch_model: { subscriptionId, epoch, model },
        }, create: { subscriptionId, epoch, model, reason: 'provider_rejected' },
        update: { contextWindowTokens: 32_000 } })
        assert.equal(row.teamId, f.teams[0]!.id)
        assert.equal(row.organizationId, f.org.id)
        assert.equal(row.isolationState, 'active')
        const updated = await f.db.modelSubscriptionModelRestriction.upsert({ where: {
          subscriptionId_epoch_model: { subscriptionId, epoch, model },
        }, create: { subscriptionId, epoch, model, reason: 'provider_rejected' },
        update: { contextWindowTokens: 32_000 } })
        assert.equal(updated.contextWindowTokens, 32_000)
      })
    })
    await t.test('a same-Team peer administrator and sibling Team cannot guess, change or insert private denials', async () => {
      for (const proof of [1, 2]) await f.scoped(proof, async () => {
        assert.equal(await f.db.modelSubscriptionModelRestriction.findUnique({ where: {
          subscriptionId_epoch_model: { subscriptionId, epoch, model },
        } }), null)
        assert.equal((await native.query('SELECT model FROM model_subscription_model_restrictions WHERE subscription_id=$1',
          [subscriptionId])).rowCount, 0)
        assert.equal((await native.query('DELETE FROM model_subscription_model_restrictions WHERE subscription_id=$1',
          [subscriptionId])).rowCount, 0)
        await assert.rejects(f.db.modelSubscriptionModelRestriction.create({ data: {
          subscriptionId, epoch, model: randomUUID(), reason: 'provider_rejected',
        } }))
        await assert.rejects(native.query(`INSERT INTO model_subscription_model_restrictions
          (subscription_id,epoch,model,reason) VALUES($1,$2,$3,'provider_rejected')`,
        [subscriptionId, epoch, randomUUID()]))
      })
    })
    await t.test('a changed credential epoch cannot accept or reuse an old denial namespace', async () => {
      await f.scoped(0, async () => {
        await assert.rejects(f.db.modelSubscriptionModelRestriction.update({ where: {
          subscriptionId_epoch_model: { subscriptionId, epoch, model },
        }, data: { model: randomUUID() } }))
        await assert.rejects(f.db.modelSubscriptionModelRestriction.create({ data: {
          subscriptionId, epoch: epoch + 1, model, reason: 'provider_rejected',
        } }))
        await mintMaintenanceCredential(f.db, subscriptionId)
        assert.equal(await f.db.modelSubscriptionModelRestriction.findUnique({ where: {
          subscriptionId_epoch_model: { subscriptionId, epoch, model },
        } }), null)
        const current = await f.db.modelSubscription.findUniqueOrThrow({ where: { id: subscriptionId } })
        await f.db.modelSubscriptionModelRestriction.create({ data: {
          subscriptionId, epoch: current.credentialEpoch, model, reason: 'provider_rejected',
        } })
      })
    })
  } finally { await native.end(); await f.close() }
})
