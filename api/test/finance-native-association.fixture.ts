import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { FinanceNativeSettlementRecordSchema } from '@nessie/schemas'
import { createFinanceNativeCoreFixture } from './finance-native-core-fixture.js'
import { createFinanceNativeSeries, executeFinanceNativeMutation } from '../src/services/finance-native-core/index.js'
import { lockFinanceNativeLedger } from '../src/services/finance-native-core/transaction.js'
import { prepareFinanceNativeAssociationReview, remapFinanceNativeAssociation } from '../src/services/finance-native-association/index.js'

export const createFinanceNativeAssociationFixture = async () => {
  const f = await createFinanceNativeCoreFixture()
  try {
    return await initializeAssociationFixture(f)
  } catch (error) {
    await f.close()
    throw error
  }
}
async function initializeAssociationFixture(f: Awaited<ReturnType<typeof createFinanceNativeCoreFixture>>) {
  await f.initialize()
  await f.grant({ resourceType: 'finance_invoice', action: 'create' })
  const assign = await f.grant({ resourceType: 'finance_invoice', action: 'assign' })
  const seedView = await f.grant({ resourceType: 'finance_invoice', action: 'view' })
  const issued = await f.finalized('invoice', (await f.saveDraft()).command)
  await f.prisma.policyRule.delete({ where: { id: seedView.id } })
  const documentId = issued.receipt.resultId
  const runtime = { crm: f.serviceDeps }
  const review = (revision = 1, recordId = 'record-2', id = documentId) => prepareFinanceNativeAssociationReview(
    f.prisma, f.actor, { contractVersion: 1, ledgerId: f.ledgerId, documentId: id,
      expectedRevision: revision, target: { ...f.reference, nativeRecordId: recordId },
      reason: 'Reviewed CRM linkage correction' }, runtime)
  const command = async (revision = 1, recordId = 'record-2', id = documentId) => {
    const result = await review(revision, recordId, id)
    return { ...result.query, key: randomUUID(), reviewHash: result.reviewHash }
  }
  const remap = (input: unknown) => remapFinanceNativeAssociation(f.prisma, f.actor, input, runtime)
  const credit = async () => {
    await f.grant({ resourceType: 'finance_credit', action: 'create' })
    const creditView = await f.grant({ resourceType: 'finance_credit', action: 'view' })
    const series = { ...f.series, key: randomUUID(), seriesId: randomUUID(), prefix: 'C/', kind: 'credit' as const }
    await createFinanceNativeSeries(f.prisma, f.actor, series)
    const input = { contractVersion: 1 as const, ledgerId: f.ledgerId, key: randomUUID(),
      originalInvoiceId: documentId, expectedCorrectionSequence: '0', issuer: f.configuration.reference,
      seriesId: series.seriesId, issueDate: '2026-11-09', reason: 'Agreed reduction',
      correction: { correctionCase: 'agreed_price_reduction', eventDate: '2026-11-09', vatStatusUnchanged: true,
        refundOrOffsetDate: null, accountingPeriodEnd: '2026-12-31', vatPeriodEnd: null,
        retentionExtensionThrough: null, legalHold: false },
      lines: [{ lineId: 'line-1', netAmount: '10.00', quantity: '1' }] }
    try { return await f.finalized('credit', input) } finally {
      await f.prisma.policyRule.delete({ where: { id: creditView.id } })
    }
  }
  const settlement = async () => {
    await f.grant({ resourceType: 'finance_settlement', action: 'create' })
    const input = { contractVersion: 1 as const, key: randomUUID(), ledgerId: f.ledgerId, settlementId: randomUUID(),
      issuer: f.configuration.reference, debtor: f.reference, payer: { reference: null, description: 'Third-party payer' },
      money: { currency: 'GBP', amount: '50.00' }, receivedDate: '2026-11-08',
      evidence: { kind: 'manual' as const, sourceKey: randomUUID(), reference: 'Observed test receipt', attachmentId: null } }
    return executeFinanceNativeMutation(f.prisma, f.actor, input, { action: 'settlement.record',
      schema: FinanceNativeSettlementRecordSchema, prepare: async (context, intent) => ({
        resultId: intent.settlementId, apply: async () => {
          await context.tx.financeNativeSettlement.create({ data: { id: intent.settlementId, ledgerId: f.ledgerId,
            issuerId: f.issuerId, issuerVersion: 1, debtorBindingId: intent.debtor.authorityBindingId,
            economicDebtor: intent.debtor as Prisma.InputJsonValue, payer: intent.payer as Prisma.InputJsonValue,
            currency: intent.money.currency, amount: intent.money.amount, receivedDate: new Date('2026-11-08T00:00:00Z'),
            sourceKey: intent.evidence.sourceKey, evidence: intent.evidence as Prisma.InputJsonValue,
            operationId: context.operationId } })
        },
      }) })
  }
  return { ...f, assign, documentId, issued, runtime, review, command, remap, credit, settlement }
}
export const associationGate = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}
export const holdFinanceNativeAssociationLedger = async (db: PrismaClient, ledgerId: string) => {
  const entered = associationGate(), resume = associationGate()
  let pid = 0
  const done = db.$transaction(async tx => {
    await lockFinanceNativeLedger(tx, ledgerId)
    pid = (await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`)[0]!.pid
    entered.release(); await resume.promise
  }, { timeout: 30000 })
  await entered.promise
  return { pid, release: async () => { resume.release(); await done } }
}
export const waitForFinanceNativeAssociationWaiters = async (db: PrismaClient, holder: number, expected: number) => {
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    const rows = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM pg_stat_activity
      WHERE ${holder}::integer = ANY(pg_blocking_pids(pid)) AND wait_event_type = 'Lock'`
    if (Number(rows[0]?.count) >= expected) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('Expected actual PostgreSQL advisory-lock overlap')
}
