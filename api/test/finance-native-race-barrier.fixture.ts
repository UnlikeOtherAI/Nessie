import assert from 'node:assert/strict'
import type { Prisma, PrismaClient } from '@prisma/client'
import { lockFinanceNativeLedger, lockFinanceNativeTeamSetup } from '../src/services/finance-native-core/transaction.js'

const gate = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}
const holdNativeLock = async (db: PrismaClient, lock: (tx: Prisma.TransactionClient) => Promise<void>) => {
  const entered = gate(), resume = gate(); let pid = 0
  const done = db.$transaction(async tx => {
    await lock(tx)
    pid = (await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`)[0]!.pid
    entered.release(); await resume.promise
  }, { isolationLevel: 'ReadCommitted', timeout: 15000 })
  await Promise.race([entered.promise, done.then(() => { throw Error('Native barrier ended before acquisition') })])
  return { pid, release: async () => { resume.release(); await done } }
}
export const holdNativeLedger = (db: PrismaClient, ledgerId: string) =>
  holdNativeLock(db, tx => lockFinanceNativeLedger(tx, ledgerId))
export const holdNativeTeamSetup = (db: PrismaClient, organizationId: string, teamId: string) =>
  holdNativeLock(db, tx => lockFinanceNativeTeamSetup(tx, organizationId, teamId))
export const waitForNativeBlockers = async (db: PrismaClient, holder: number, expected: number) => {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const rows = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM pg_stat_activity
      WHERE ${holder}::integer = ANY(pg_blocking_pids(pid)) AND wait_event_type = 'Lock'`
    if (Number(rows[0]?.count) >= expected) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('Expected actual PostgreSQL advisory-lock overlap')
}
