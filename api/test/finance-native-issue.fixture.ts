import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { createFinanceNativeCoreFixture } from './finance-native-core-fixture.js'
import { createFinanceNativeIssueService } from '../src/services/finance-native-issue/index.js'
import { lockFinanceNativeLedger } from '../src/services/finance-native-core/transaction.js'
import { lockFinanceDraftTeam } from '../src/services/finance-drafts/receipts.js'

export const issueGate = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}
export const createFinanceNativeIssueFixture = async (country: 'GB' | 'CZ' = 'GB') => {
  const f = await createFinanceNativeCoreFixture(country)
  await f.initialize()
  await f.grant({ resourceType: 'finance_invoice', action: 'create' })
  const issueService = createFinanceNativeIssueService(f.serviceDeps)
  const financialState = async () => ({
    documents: await f.prisma.financeNativeDocument.count({ where: { ledgerId: f.ledgerId } }),
    operations: await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId } }),
    events: await f.prisma.financeNativeEvent.count({ where: { ledgerId: f.ledgerId } }),
    components: await f.prisma.financeNativeDocumentComponent.count({ where: { ledgerId: f.ledgerId } }),
    associations: await f.prisma.financeNativeAssociation.count({ where: { ledgerId: f.ledgerId } }),
    nextNumber: (await f.prisma.financeNativeSeries.findFirstOrThrow({ where: {
      ledgerId: f.ledgerId, id: f.series.seriesId } })).nextNumber,
  })
  const hold = async (draft = false) => {
    const entered = issueGate(), resume = issueGate(); let pid = 0
    const done = f.prisma.$transaction(async tx => {
      if (draft) await lockFinanceDraftTeam(tx, f.org.id, f.team.id)
      else await lockFinanceNativeLedger(tx, f.ledgerId)
      pid = (await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`)[0]!.pid
      entered.release(); await resume.promise
    }, { timeout: 15000 })
    await entered.promise
    return { pid, release: async () => { resume.release(); await done } }
  }
  return { ...f, issueService, financialState, hold }
}
export const waitForIssueBlockers = async (db: PrismaClient, holder: number, expected: number) => {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const rows = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM pg_stat_activity
      WHERE ${holder}::integer = ANY(pg_blocking_pids(pid)) AND wait_event_type = 'Lock'`
    if ((rows[0]?.count ?? 0n) >= BigInt(expected)) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('Expected actual PostgreSQL source/issue lock overlap')
}
