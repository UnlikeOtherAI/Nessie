import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceNativeCreditFixture } from './finance-native-credit-db.fixture.js'
import { lockFinanceNativeLedger } from '../src/services/finance-native-core/transaction.js'

import { prepareNumberedFinanceCredit } from '../src/services/finance-native-credit/index.js'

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
    { timeout: 240000 }, async t => {
      const f = await createFinanceNativeCreditFixture(); t.after(f.close)
      const command = f.command('60.00')
      const blocker = await holdCreditLedger(f.prisma, f.ledgerId)
      const secondCommand = sameKey ? command : { ...command, key: randomUUID() }
      const runtime = { crm: f.serviceDeps, files: f.files }
      const first = prepareNumberedFinanceCredit(f.prisma, f.actor, command, runtime)
      const second = prepareNumberedFinanceCredit(f.prisma, f.actor, secondCommand, runtime)
      const preparations = Promise.all([first, second])
      try { await waitForCreditWaiters(f.prisma, blocker.pid, 2) } finally { await blocker.release() }
      const prepared = await preparations
      if (sameKey) {
        assert.deepEqual(prepared[0].receipt, prepared[1].receipt)
        assert.equal(prepared.filter(value => value.replayed).length, 1)
        const final = await f.recordCredit(command)
        assert.deepEqual((await f.lifecycle.finalize(f.actor, final.command)).receipt, final.receipt)
      } else {
        assert.notEqual(prepared[0].receipt.resultId, prepared[1].receipt.resultId)
        const outcomes = await Promise.allSettled([f.recordCredit(command), f.recordCredit(secondCommand)])
        assert.equal(outcomes.filter(value => value.status === 'fulfilled').length, 1)
        const refused = outcomes.find(value => value.status === 'rejected')
        assert.ok(refused?.status === 'rejected')
        assert.equal(refused.reason.reason, 'stale_correction')
      }
      assert.equal(await f.prisma.financeNativeLegalFinalization.count({
        where: { ledgerId: f.ledgerId, document: { kind: 'credit' } } }), 1)
      assert.equal(await f.prisma.financeNativeDocument.count({
        where: { ledgerId: f.ledgerId, kind: 'credit' } }), sameKey ? 1 : 2)
      assert.equal((await f.prisma.financeNativeSeries.findFirstOrThrow({
        where: { id: f.creditSeries.seriesId } })).nextNumber, sameKey ? 2n : 3n)
    })

for (const revoke of ['policy', 'authority'] as const)
  dbTest('credit ' + revoke + ' withdrawal during a real lock wait refuses before effects',
    { timeout: 240000 }, async t => {
      const f = await createFinanceNativeCreditFixture(); t.after(f.close)
      const command = f.command(), blocker = await holdCreditLedger(f.prisma, f.ledgerId)
      const pending = f.recordCredit(command)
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
