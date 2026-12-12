import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { withSmsNumber } from './sms-domain-support.js'
import { releaseSmsNumber, reconcileSmsRelease } from '../src/sms-number-lifecycle.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'

if (!process.env.DATABASE_URL) throw new Error('SMS service tests require DATABASE_URL; refusing silent skip')
const barrier = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}
test('verified release survives billing cancellation outage and recovers without a second DELETE', async () => {
  await withSmsNumber(async (f) => {
    let deletes = 0, ends = 0
    f.deps.provider.fetchImpl = async () => { deletes++; return new Response(null, { status: 204 }) }
    f.deps.endNumberBilling = async () => { ends++; if (ends === 1) throw new Error('UOA unavailable') }
    await assert.rejects(releaseSmsNumber(f.deps, f.actor, {
      numberId: f.number.id, revision: 0, idempotencyKey: randomUUID(),
    }))
    const operation = await f.prisma.smsOperation.findFirstOrThrow({ where: {
      numberId: f.number.id, kind: 'release',
    } })
    assert.equal(operation.state, 'released_billing_pending')
    assert.equal((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: f.number.id } })).status, 'released')
    assert.equal(await reconcileSmsRelease(f.deps, f.actor, operation.id), 'succeeded')
    assert.equal(deletes, 1); assert.equal(ends, 2)
  })
})
test('reassignment cannot overlap DELETE; stale reconciliation cannot revive a released number',
  { timeout: 30000 }, async () => withSmsNumber(async (f) => {
  const deleting = barrier(), finishDelete = barrier(), reading = barrier(), finishRead = barrier()
  f.deps.provider.fetchImpl = async (_url, init) => {
    if (init?.method === 'DELETE') {
      deleting.resolve(); await finishDelete.promise
      return new Response(null, { status: 204 })
    }
    reading.resolve(); await finishRead.promise
    return new Response(JSON.stringify({ sid: f.number.providerSid, account_sid: f.number.accountSid,
      phone_number: f.number.number }))
  }
  const releasing = releaseSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
    idempotencyKey: randomUUID() })
  await deleting.promise
  const suspended = await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: f.number.id } })
  assert.equal(suspended.status, 'suspended')
  await assert.rejects(allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: suspended.revision,
    teamId: f.teams[0]!.id, name: 'Forbidden during release', description: '' }), { code: 'NUMBER_UNAVAILABLE' })
  const operation = await f.prisma.smsOperation.findFirstOrThrow({ where: { numberId: f.number.id, kind: 'release' } })
  const reconciling = reconcileSmsRelease(f.deps, f.actor, operation.id)
  await reading.promise
  finishDelete.resolve(); await releasing
  finishRead.resolve()
  assert.equal(await reconciling, 'succeeded')
  assert.equal((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: f.number.id } })).status, 'released')
}))

test('positive reconciliation before DELETE finishes keeps release fenced', { timeout: 30000 }, async () => {
  await withSmsNumber(async (f) => {
    const deleting = barrier(), finishDelete = barrier()
    f.deps.provider.fetchImpl = async (_url, init) => {
      if (init?.method === 'DELETE') {
        deleting.resolve(); await finishDelete.promise
        return new Response(null, { status: 204 })
      }
      return new Response(JSON.stringify({ sid: f.number.providerSid, account_sid: f.number.accountSid,
        phone_number: f.number.number }))
    }
    const releasing = releaseSmsNumber(f.deps, f.actor, {
      numberId: f.number.id, revision: 0, idempotencyKey: randomUUID(),
    })
    await deleting.promise
    try {
      const operation = await f.prisma.smsOperation.findFirstOrThrow({
        where: { numberId: f.number.id, kind: 'release' },
      })
      assert.equal(await reconcileSmsRelease(f.deps, f.actor, operation.id), 'dispatching')
      const number = await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: f.number.id } })
      assert.equal(number.status, 'suspended')
      await assert.rejects(allocateSmsNumber(f.deps, f.actor, {
        numberId: number.id, revision: number.revision, teamId: f.teams[0]!.id, name: 'Blocked', description: '',
      }), { code: 'NUMBER_UNAVAILABLE' })
    } finally { finishDelete.resolve(); await releasing }
  })
})

test('changed provider account cannot release or reconcile a paid number', async () => {
  await withSmsNumber(async (f) => {
    f.deps.provider.config.accountSid = 'AC' + randomUUID().replaceAll('-', '')
    let requests = 0
    f.deps.provider.fetchImpl = async () => { requests++; return new Response('{"code":20404}', { status: 404 }) }
    await assert.rejects(releaseSmsNumber(f.deps, f.actor, {
      numberId: f.number.id, revision: 0, idempotencyKey: randomUUID(),
    }), { code: 'PROVIDER_ACCOUNT_CHANGED' })
    const operation = await f.prisma.smsOperation.create({ data: {
      organizationId: f.organizationId, numberId: f.number.id, kind: 'release', state: 'uncertain',
      actorUserId: f.actor.userId, key: randomUUID(), input: {},
    } })
    await assert.rejects(reconcileSmsRelease(f.deps, f.actor, operation.id), { code: 'PROVIDER_ACCOUNT_CHANGED' })
    assert.equal(requests, 0)
    assert.equal((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: f.number.id } })).status, 'active')
  })
})
