import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { createFinanceNativeCoreFixture } from './finance-native-core-fixture.js'
import { createFinanceNativeSettlementService, createFinanceNativeSettlementReadService } from '../src/services/finance-native-settlement/index.js'
import { lockFinanceNativeLedger } from '../src/services/finance-native-core/transaction.js'

export const settlementGate = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}
export const holdSettlementLedger = async (db: PrismaClient, ledgerId: string) => {
  const entered = settlementGate(), resume = settlementGate(); let pid = 0
  const done = db.$transaction(async tx => {
    await lockFinanceNativeLedger(tx, ledgerId)
    pid = (await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`)[0]!.pid
    entered.release(); await resume.promise
  }, { isolationLevel: 'ReadCommitted', timeout: 15000 })
  await entered.promise
  return { pid, release: async () => { resume.release(); await done } }
}
export const waitSettlementBlockers = async (db: PrismaClient, holder: number, expected: number) => {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const rows = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM pg_stat_activity
      WHERE ${holder}::integer = ANY(pg_blocking_pids(pid)) AND wait_event_type = 'Lock'`
    if (Number(rows[0]?.count) >= expected) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('Expected actual settlement PostgreSQL lock overlap')
}
export const createSettlementFixture = async () => {
  const f = await createFinanceNativeCoreFixture()
  await f.configure()
  await f.grant({ resourceType: 'finance_settlement', action: 'create' })
  const settlements = createFinanceNativeSettlementService(f.serviceDeps)
  const reads = createFinanceNativeSettlementReadService(f.prisma)
  const base = () => ({ contractVersion: 1 as const, key: randomUUID(), ledgerId: f.ledgerId,
    settlementId: randomUUID(), issuer: f.configuration.reference, debtor: f.reference,
    payer: { reference: { ...f.reference, nativeRecordId: 'record-2' }, description: 'Observed third-party payer' },
    money: { currency: 'GBP' as const, amount: '9007199254740993.01' }, receivedDate: '2026-11-07',
    evidence: { kind: 'manual' as const, sourceKey: randomUUID(), reference: 'Observed receipt ref 03',
      attachmentId: null as string | null } })
  const request = async (input = base()) => ({ ...input,
    reviewed: await settlements.reviewFinanceNativeSettlement(f.actor, input) })
  return { ...f, settlements, reads, base, request }
}
