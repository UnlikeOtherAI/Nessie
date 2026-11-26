import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceNativeCreditFixture } from './finance-native-credit-db.fixture.js'
import { lockFinanceNativeLedger } from '../src/services/finance-native-core/transaction.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
const gate = () => { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release } }
async function holdCreditLedger(db: PrismaClient, ledgerId: string) {
  const entered = gate(), resume = gate(); let pid = 0
  const done = db.$transaction(async tx => {
    await lockFinanceNativeLedger(tx, ledgerId)
    pid = (await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`)[0]!.pid
    entered.release(); await resume.promise
  }, { isolationLevel: 'ReadCommitted', timeout: 15000 })
  await entered.promise
  return { pid, release: async () => { resume.release(); await done } }
}
async function waitForCreditWaiters(db: PrismaClient, pid: number, count: number) {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const rows = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM pg_stat_activity
      WHERE ${pid}::integer = ANY(pg_blocking_pids(pid)) AND wait_event_type='Lock'`
    if (Number(rows[0]?.count) >= count) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('Expected actual PostgreSQL credit lock overlap')
}
for (const sameKey of [true, false])
  dbTest('two actual credit waiters with ' + (sameKey ? 'one key replay once' : 'different keys share correction CAS'),
    { timeout: 25000 }, async t => {
      const f = await createFinanceNativeCreditFixture(); t.after(f.close)
      const command = f.command('60.00')
      const blocker = await holdCreditLedger(f.prisma, f.ledgerId)
      const first = f.recordSynthetic(command)
      const second = f.recordSynthetic(sameKey ? command : { ...command, key: randomUUID() })
      const settled = Promise.allSettled([first, second])
      try { await waitForCreditWaiters(f.prisma, blocker.pid, 2) } finally { await blocker.release() }
      const results = await settled
      const accepted = results.filter(value => value.status === 'fulfilled')
      assert.equal(accepted.length, sameKey ? 2 : 1)
      if (sameKey) {
        assert.ok(results[0].status === 'fulfilled' && results[1].status === 'fulfilled')
        assert.deepEqual(results[0].value.receipt, results[1].value.receipt)
        assert.equal(results.filter(value => value.status === 'fulfilled' && value.value.replayed).length, 1)
      } else {
        const refused = results.find(value => value.status === 'rejected')
        assert.ok(refused?.status === 'rejected'); assert.equal(refused.reason.reason, 'stale_correction')
      }
      assert.equal(await f.prisma.financeNativeDocument.count({ where: { ledgerId: f.ledgerId, kind: 'credit' } }), 1)
      assert.equal((await f.prisma.financeNativeSeries.findFirstOrThrow({
        where: { id: f.creditSeries.seriesId } })).nextNumber, 2n)
    })

for (const revoke of ['policy', 'authority'] as const)
  dbTest('credit ' + revoke + ' withdrawal during a real lock wait refuses before effects',
    { timeout: 25000 }, async t => {
      const f = await createFinanceNativeCreditFixture(); t.after(f.close)
      const command = f.command(), blocker = await holdCreditLedger(f.prisma, f.ledgerId)
      const pending = f.recordSynthetic(command)
      const refused = assert.rejects(pending, { reason: revoke === 'policy' ? 'policy_denied' : 'authority_denied' })
      try {
        await waitForCreditWaiters(f.prisma, blocker.pid, 1)
        if (revoke === 'policy') await f.prisma.policyRule.deleteMany({ where: {
          organizationId: f.org.id, resourceType: 'finance_credit', action: 'create' } })
        else await f.prisma.uoaAssuranceCredential.update({ where: { id: f.human.identity.assuranceCredentialId },
          data: { revokedAt: new Date() } })
      } finally { await blocker.release() }
      await refused
      assert.equal(await f.prisma.financeNativeOperation.count({
        where: { ledgerId: f.ledgerId, key: command.key } }), 0)
      assert.equal(await f.prisma.financeNativeDocument.count({ where: { ledgerId: f.ledgerId, kind: 'credit' } }), 0)
    })
