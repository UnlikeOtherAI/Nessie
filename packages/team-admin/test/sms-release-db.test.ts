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
test('reassignment cannot overlap DELETE; stale reconciliation cannot revive a released number', { timeout: 30000 }, async () => withSmsNumber(async (f) => {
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
  const releasing = releaseSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0, idempotencyKey: randomUUID() })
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
