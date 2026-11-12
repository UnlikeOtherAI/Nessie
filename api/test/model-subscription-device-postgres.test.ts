import assert from 'node:assert/strict'
import dns from 'node:dns/promises'
import { syncBuiltinESMExports } from 'node:module'
import test, { type TestContext } from 'node:test'
import { sweepSubscriptionVaultTombstones } from '@nessie/model-subscriptions'
import { mockPinnedFetch } from '../../packages/runtime/test/mock-pinned-fetch.js'
import { barrier, subscriptionDatabase } from '../../packages/model-subscriptions/test/subscription-db-fixture.js'
import {
  cancelDeviceAuthorization, confirmDeviceAuthorization, pollDeviceAuthorization,
  startDeviceAuthorization, sweepExpiredSubscriptionDeviceStates,
} from '../src/services/model-subscription-device.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const ready = () => Response.json({ access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 3600 })

const device = async (t: TestContext, exchange: () => Promise<Response> = async () => ready()) => {
  const f = await subscriptionDatabase(t)
  mockPinnedFetch(t)
  t.mock.method(dns, 'lookup', async () => [{ address: '93.184.216.34', family: 4 }])
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  let polls = 0
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (String(url).endsWith('openid-configuration')) return Response.json({
      device_authorization_endpoint: 'https://auth.x.ai/oauth2/device/code',
      token_endpoint: 'https://auth.x.ai/oauth2/token',
    })
    if (String(url).endsWith('/device/code')) return Response.json({
      device_code: 'test-device', user_code: 'TEST', verification_uri: 'https://accounts.x.ai/device',
      interval: 1, expires_in: 900,
    })
    polls++
    return exchange()
  })
  const start = await startDeviceAuthorization(f.deps, { ...f.owner, providerKey: 'grok' })
  f.advance(1_001)
  const input = { ...f.owner, stateToken: start.stateToken }
  return { ...f, input, polls: () => polls }
}

dbTest('two polls share one exchange, hold the lease until publication and confirm only once', { timeout: 30_000 }, async t => {
  const entered = barrier(), finish = barrier()
  const f = await device(t, async () => { entered.release(); await finish.promise; return ready() })
  t.after(finish.release)
  const first = pollDeviceAuthorization(f.deps, f.input)
  await entered.promise
  assert.equal((await pollDeviceAuthorization(f.deps, f.input)).status, 'pending')
  assert.equal(f.polls(), 1)
  assert.ok((await f.prisma.modelSubscriptionAuthState.findUniqueOrThrow({
    where: { token: f.input.stateToken },
  })).leaseId)
  finish.release()
  assert.equal((await first).status, 'awaiting_confirmation')
  const results = await Promise.allSettled([
    confirmDeviceAuthorization(f.deps, f.input), confirmDeviceAuthorization(f.deps, f.input),
  ])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(await f.prisma.modelSubscription.count({ where: f.owner }), 1)
  await sweepSubscriptionVaultTombstones(f.deps)
  assert.equal(f.store.entries.size, 1)
  assert.equal((await pollDeviceAuthorization(f.deps, f.input)).status, 'expired')
})

dbTest('cancel during exchange prevents publication and later cleanup deletes its staged grant', { timeout: 30_000 }, async t => {
  const entered = barrier(), finish = barrier()
  const f = await device(t, async () => { entered.release(); await finish.promise; return ready() })
  t.after(finish.release)
  const poll = pollDeviceAuthorization(f.deps, f.input)
  await entered.promise
  await cancelDeviceAuthorization(f.deps, f.input)
  finish.release()
  assert.equal((await poll).status, 'expired')
  await assert.rejects(confirmDeviceAuthorization(f.deps, f.input))
  assert.equal(await f.prisma.modelSubscription.count({ where: f.owner }), 0)
  f.advance()
  await sweepSubscriptionVaultTombstones(f.deps)
  assert.equal(f.store.entries.size, 0)
})

dbTest('cancel wins against confirmation before its publication transaction', { timeout: 30_000 }, async t => {
  const f = await device(t)
  await pollDeviceAuthorization(f.deps, f.input)
  const entered = barrier(), finish = barrier(), write = f.store.write
  f.store.write = async input => { entered.release(); await finish.promise; await write(input) }
  t.after(finish.release)
  const confirmation = confirmDeviceAuthorization(f.deps, f.input)
  const refused = assert.rejects(confirmation)
  await entered.promise
  await cancelDeviceAuthorization(f.deps, f.input)
  finish.release()
  await refused
  assert.equal(await f.prisma.modelSubscription.count({ where: f.owner }), 0)
  f.advance()
  await sweepSubscriptionVaultTombstones(f.deps)
  assert.equal(f.store.entries.size, 0)
})

dbTest('expiry and transient deletion failure recover without a browser request', { timeout: 30_000 }, async t => {
  const f = await device(t)
  await pollDeviceAuthorization(f.deps, f.input)
  f.advance(20 * 60_000)
  await sweepExpiredSubscriptionDeviceStates(f.deps)
  const state = await f.prisma.modelSubscriptionAuthState.findUniqueOrThrow({ where: { token: f.input.stateToken } })
  assert.ok(state.consumedAt)
  assert.deepEqual(state.payload, {})
  const remove = f.store.remove
  f.store.remove = async () => { throw new Error('temporary vault outage') }
  await sweepSubscriptionVaultTombstones(f.deps)
  assert.equal(f.store.entries.size, 1)
  f.store.remove = remove
  f.advance()
  await sweepSubscriptionVaultTombstones(f.deps)
  assert.equal(f.store.entries.size, 0)
})

dbTest('expired in-flight polling is consumed and cannot be retried or publish late', { timeout: 30_000 }, async t => {
  const entered = barrier(), finish = barrier()
  const f = await device(t, async () => { entered.release(); await finish.promise; return ready() })
  t.after(finish.release)
  const first = pollDeviceAuthorization(f.deps, f.input)
  await entered.promise
  f.advance()
  await sweepExpiredSubscriptionDeviceStates(f.deps)
  assert.equal((await pollDeviceAuthorization(f.deps, f.input)).status, 'expired')
  assert.equal(f.polls(), 1)
  finish.release()
  assert.equal((await first).status, 'expired')
  f.advance()
  await sweepSubscriptionVaultTombstones(f.deps)
  assert.equal(f.store.entries.size, 0)
})

dbTest('slow-down publication keeps the new interval and releases only its owned lease', { timeout: 30_000 }, async t => {
  const f = await device(t, async () => Response.json({ error: 'slow_down' }, { status: 400 }))
  const result = await pollDeviceAuthorization(f.deps, f.input)
  assert.deepEqual(result, { status: 'pending', intervalMs: 10_000 })
  await pollDeviceAuthorization(f.deps, f.input)
  assert.equal(f.polls(), 1)
  const state = await f.prisma.modelSubscriptionAuthState.findUniqueOrThrow({ where: { token: f.input.stateToken } })
  assert.equal(state.leaseId, null)
  assert.equal(state.pollLeaseUntil, null)
  f.advance(10_001)
  await pollDeviceAuthorization(f.deps, f.input)
  assert.equal(f.polls(), 2)
})
