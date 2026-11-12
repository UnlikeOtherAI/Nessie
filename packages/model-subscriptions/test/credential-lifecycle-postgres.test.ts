import assert from 'node:assert/strict'
import test from 'node:test'
import {
  disconnectSubscription, fenceExpiredSubscriptionRefreshes, linkSubscription, listUserSubscriptions,
  prepareSubscriptionLink, requireSubscriptionAdapter, resolveSubscriptionCredential, resolveSubscriptionModels,
  stageSubscriptionSecret, sweepSubscriptionVaultTombstones,
} from '../src/index.js'
import { barrier, subscriptionDatabase } from './subscription-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const identity = { providerAccountId: 'test-provider-account' }
const fresh = { accessToken: 'fresh-test-token' }
const expiring = { accessToken: 'old-test-token', refreshToken: 'one-shot-test-token', expiresAt: 1 }

dbTest('UOA subscriptions list, discover and spend without local membership; denial/outage refuse', { timeout: 30_000 }, async t => {
  const f = await subscriptionDatabase(t)
  const adapter = requireSubscriptionAdapter('grok')
  const discover = adapter.discoverModels
  adapter.discoverModels = async () => [{ model: 'test-model', displayName: 'Test model', availability: 'listed' }]
  t.after(() => { adapter.discoverModels = discover })
  const { subscription } = await linkSubscription(f.deps, { ...f.owner, providerKey: 'grok', identity, bundle: fresh })
  const input = { ...f.owner, expectedOwnerUserId: f.owner.userId, subscriptionId: subscription.id }
  assert.equal(await f.prisma.organizationMember.count({ where: f.owner }), 0)
  assert.equal((await listUserSubscriptions(f.deps, f.owner)).length, 1)
  assert.equal((await resolveSubscriptionModels(f.deps, input)).models.length, 1)
  assert.equal((await resolveSubscriptionCredential(f.deps, input)).accessToken, fresh.accessToken)
  await assert.rejects(listUserSubscriptions({ ...f.deps, ownerAuthority: undefined }, f.owner))
  for (const access of ['denied', 'unavailable'] as const) {
    f.setAccess(access)
    await assert.rejects(listUserSubscriptions(f.deps, f.owner))
    await assert.rejects(resolveSubscriptionModels(f.deps, input))
    await assert.rejects(resolveSubscriptionCredential(f.deps, input))
  }
})

dbTest('a delayed refresh loses to relink and its staged token is never returned', { timeout: 30_000 }, async t => {
  const f = await subscriptionDatabase(t)
  const { subscription } = await linkSubscription(f.deps, { ...f.owner, providerKey: 'grok', identity, bundle: expiring })
  const input = { organizationId: f.owner.organizationId, subscriptionId: subscription.id }
  const entered = barrier(), finish = barrier()
  const adapter = requireSubscriptionAdapter('grok'), original = adapter.refresh
  adapter.refresh = async () => { entered.release(); await finish.promise; return { accessToken: 'stale-refresh' } }
  t.after(() => { finish.release(); adapter.refresh = original })
  const pending = resolveSubscriptionCredential(f.deps, input)
  const rejected = assert.rejects(pending, { code: 'MODEL_SUBSCRIPTION_EPOCH_CONFLICT' })
  await entered.promise
  await linkSubscription(f.deps, { ...f.owner, subscriptionId: subscription.id, providerKey: 'grok', identity, bundle: fresh })
  finish.release()
  await rejected
  assert.equal((await resolveSubscriptionCredential(f.deps, input)).accessToken, fresh.accessToken)
  f.advance()
  await sweepSubscriptionVaultTombstones(f.deps)
  assert.equal(f.store.entries.size, 1)
  assert.equal((await resolveSubscriptionCredential(f.deps, input)).accessToken, fresh.accessToken)
})

dbTest('disconnect cleanup failure and legacy tombstones cannot delete a relinked generation', { timeout: 30_000 }, async t => {
  const f = await subscriptionDatabase(t)
  const { subscription } = await linkSubscription(f.deps, { ...f.owner, providerKey: 'grok', identity, bundle: fresh })
  const input = { ...f.owner, subscriptionId: subscription.id }
  const old = await f.prisma.modelSubscriptionCredential.findUniqueOrThrow({
    where: { subscriptionId: subscription.id },
  })
  const remove = f.store.remove
  f.store.remove = async () => { throw new Error('simulated vault outage') }
  await disconnectSubscription(f.deps, input)
  await linkSubscription(f.deps, { ...input, providerKey: 'grok', identity, bundle: { accessToken: 'relinked' } })
  const pointer = await f.prisma.modelSubscriptionCredential.findUniqueOrThrow({
    where: { subscriptionId: subscription.id },
  })
  assert.notEqual(pointer.vaultSecretName, old.vaultSecretName)
  // Legacy cleanup intents were not fenced. Even one naming the current pointer must defer.
  await f.prisma.modelSubscriptionVaultTombstone.create({
    data: { ...f.owner, vaultSecretName: pointer.vaultSecretName },
  })
  f.store.remove = remove
  f.advance()
  await sweepSubscriptionVaultTombstones(f.deps)
  assert.equal(f.store.entries.has(old.vaultSecretName), false)
  assert.equal((await resolveSubscriptionCredential(f.deps, input)).accessToken, 'relinked')
})

for (const failure of ['lost response', 'vault failure', 'publication failure'] as const) {
  dbTest(`refresh ${failure} requires reconnect without a second refresh`, { timeout: 30_000 }, async t => {
    const f = await subscriptionDatabase(t)
    const { subscription } = await linkSubscription(f.deps, { ...f.owner, providerKey: 'grok', identity, bundle: expiring })
    const input = { ...f.owner, subscriptionId: subscription.id }
    const adapter = requireSubscriptionAdapter('grok'), original = adapter.refresh
    let calls = 0
    adapter.refresh = async () => {
      calls++
      if (failure === 'lost response') throw new Error('response lost after token consumption')
      return { accessToken: 'rotated', refreshToken: 'rotated-refresh', expiresAt: Date.now() + 3_600_000 }
    }
    t.after(() => { adapter.refresh = original })
    const write = f.store.write
    f.store.write = async input => {
      await write(input)
      if (failure === 'vault failure') throw new Error('vault write response lost')
      if (failure === 'publication failure') f.advance()
    }
    await assert.rejects(resolveSubscriptionCredential(f.deps, input))
    await assert.rejects(resolveSubscriptionCredential(f.deps, input))
    assert.equal(calls, 1)
    assert.equal((await f.prisma.modelSubscription.findUniqueOrThrow({ where: { id: subscription.id } })).status,
      'needs_reauthorization')
  })
}

dbTest('two readers wait for one published refresh', { timeout: 30_000 }, async t => {
  const f = await subscriptionDatabase(t)
  const { subscription } = await linkSubscription(f.deps, { ...f.owner, providerKey: 'grok', identity, bundle: expiring })
  const input = { ...f.owner, subscriptionId: subscription.id }
  const entered = barrier(), finish = barrier()
  const adapter = requireSubscriptionAdapter('grok'), original = adapter.refresh
  let calls = 0
  adapter.refresh = async () => { calls++; entered.release(); await finish.promise; return fresh }
  t.after(() => { finish.release(); adapter.refresh = original })
  const first = resolveSubscriptionCredential(f.deps, input)
  await entered.promise
  const second = resolveSubscriptionCredential(f.deps, input)
  finish.release()
  const result = await Promise.all([first, second])
  assert.deepEqual(result.map(row => row.accessToken), [fresh.accessToken, fresh.accessToken])
  assert.equal(calls, 1)
  assert.equal(result[0]?.epoch, result[1]?.epoch)
})

dbTest('expired claims require reconnect and an expired staged link cannot publish', { timeout: 30_000 }, async t => {
  const f = await subscriptionDatabase(t)
  const { subscription } = await linkSubscription(f.deps, { ...f.owner, providerKey: 'grok', identity, bundle: fresh })
  await f.prisma.modelSubscription.update({ where: { id: subscription.id }, data: { refreshClaimedAt: new Date(1) } })
  await fenceExpiredSubscriptionRefreshes(f.deps)
  await assert.rejects(resolveSubscriptionCredential(f.deps, { ...f.owner, subscriptionId: subscription.id }))
  const publish = await prepareSubscriptionLink(f.deps,
    { ...f.owner, subscriptionId: subscription.id, providerKey: 'grok', identity, bundle: fresh })
  f.advance()
  await sweepSubscriptionVaultTombstones(f.deps)
  await assert.rejects(f.prisma.$transaction(publish))
  assert.equal((await f.prisma.modelSubscription.findUniqueOrThrow({ where: { id: subscription.id } })).status,
    'needs_reauthorization')
})

dbTest('rollback preserves staged cleanup and late vault writes rearm a completed deletion', { timeout: 30_000 }, async t => {
  const f = await subscriptionDatabase(t)
  const publish = await prepareSubscriptionLink(f.deps, { ...f.owner, providerKey: 'grok', identity, bundle: fresh })
  await assert.rejects(f.prisma.$transaction(async tx => { await publish(tx); throw new Error('rollback') }))
  assert.equal(await f.prisma.modelSubscription.count({ where: f.owner }), 0)
  f.advance()
  await sweepSubscriptionVaultTombstones(f.deps)
  assert.equal(f.store.entries.size, 0)
  const entered = barrier(), finish = barrier(), write = f.store.write
  f.store.write = async input => { entered.release(); await finish.promise; await write(input) }
  const late = stageSubscriptionSecret(f.deps, { ...f.owner, subscriptionId: 'late', bundle: fresh })
  const rejected = assert.rejects(late)
  await entered.promise
  f.advance()
  await sweepSubscriptionVaultTombstones(f.deps)
  finish.release()
  await rejected
  assert.equal(f.store.entries.size, 1)
  f.advance()
  await sweepSubscriptionVaultTombstones(f.deps)
  assert.equal(f.store.entries.size, 0)
})
