import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { FinanceDraftContentSchema, FinanceNativeSettlementRecordSchema, FinanceNativeAssociationRemapSchema,
  type FinanceNativeAllocationSource, type FinanceClientRef } from '@nessie/schemas'
import { FinanceNativeCreditCommitSchema } from '@nessie/schemas/finance-native-operations'
import { FinanceNativeIssueRuleInputSchema } from '@nessie/schemas/finance-native-rules'
import { createFinanceNativeCoreFixture } from './finance-native-core-fixture.js'
import { draftEntered } from './finance-drafts-fixture.js'
import { createFinanceNativeReadService } from '../src/services/finance-native-read/index.js'
import { createFinanceNativeSeries, executeFinanceNativeMutation } from '../src/services/finance-native-core/index.js'
import { allocateFinanceNativeSource, reverseFinanceNativeAllocation,
  recordFinanceNativeRefund } from '../src/services/finance-native-allocation/index.js'

/** Uses supported full GB legal evidence and the real kernel. Seed writers below are fixture-only interfaces. */
export async function createFinanceNativeAllocationFixture() {
  const f = await createFinanceNativeCoreFixture()
  await f.initialize()
  for (const action of ['create', 'link', 'revoke', 'view'] as const)
    await f.grant({ resourceType: 'finance_settlement', action })
  for (const resourceType of ['finance_invoice', 'finance_credit'] as const)
    for (const action of ['create', 'view'] as const) await f.grant({ resourceType, action })
  const sequence = async () => (await f.prisma.financeNativeLedger.findUniqueOrThrow({
    where: { id: f.ledgerId }, select: { lastSequence: true } })).lastSequence.toString()
  const base = () => ({ contractVersion: 1 as const, key: randomUUID(), ledgerId: f.ledgerId })
  const invoice = async (recordId = 'record-1') => {
    const request = f.request(recordId)
    request.content = FinanceDraftContentSchema.parse({ ...request.content,
      issueDate: draftEntered('2026-01-05'), dueDate: draftEntered('2026-01-19'),
      terms: draftEntered('Agreed payment by 19 January 2026'), billTo: { ...request.content.billTo,
        commercial: { legalName: draftEntered('Fixture Debtor Ltd'), address: {
          lines: [draftEntered('2 Fixture Street')], locality: draftEntered('Fixture Town'),
          postalCode: draftEntered('12345'), countryCode: draftEntered('GB') } } },
      lines: request.content.lines.map(line => ({ ...line, tax: draftEntered({ mode: 'exclusive',
        components: [{ componentId: 'vat', ratePercent: '20' }] }) })) })
    await f.drafts.save(f.actor, request)
    const event = await f.prisma.financeDraftEvent.findFirstOrThrow({ where: { draftId: request.draftId,
      organizationId: f.org.id, teamId: f.team.id, revision: 1 } })
    const command = { ...base(), draftId: request.draftId, expectedDraftRevision: 1,
      expectedDraftHash: event.contentHash, issuer: f.configuration.reference, seriesId: f.series.seriesId,
      facts: { ...f.facts, supplyDate: '2026-01-05', taxPointDate: '2026-01-05',
        plannedAvailabilityDate: '2026-01-05', vatPeriodEnd: '2026-01-31' } }
    return f.finalized('invoice',command)
  }
  const settlement = async (amount = '150.00', debtor: FinanceClientRef = f.reference, currency = 'GBP') => {
    const input = FinanceNativeSettlementRecordSchema.parse({ ...base(), settlementId: randomUUID(),
      issuer: f.configuration.reference, debtor, payer: { reference: null, description: 'Observed third-party payer' },
      money: { currency, amount }, receivedDate: '2026-01-05', evidence: { kind: 'manual',
        sourceKey: randomUUID(), reference: 'Observed incoming receipt', attachmentId: null } })
    const result = await executeFinanceNativeMutation(f.prisma, f.actor, input, {
      schema: FinanceNativeSettlementRecordSchema, action: 'settlement.record',
      prepare: async (context, command) => ({ resultId: command.settlementId, apply: async () => {
        await context.tx.financeNativeSettlement.create({ data: { id: command.settlementId,
          ledgerId: f.ledgerId, issuerId: f.issuerId, issuerVersion: 1,
          debtorBindingId: debtor.authorityBindingId, economicDebtor: debtor as Prisma.InputJsonValue,
          payer: command.payer as Prisma.InputJsonValue, currency: command.money.currency, amount: command.money.amount,
          receivedDate: new Date(command.receivedDate + 'T00:00:00Z'), sourceKey: command.evidence.sourceKey,
          evidence: command.evidence as Prisma.InputJsonValue, operationId: context.operationId } })
      } }),
    })
    return { source: { kind: 'settlement' as const, settlementId: result.receipt.resultId }, result, input }
  }
  const credit = async (originalInvoiceId: string) => {
    const original = await f.prisma.financeNativeDocument.findFirstOrThrow({ where: {
      ledgerId: f.ledgerId, id: originalInvoiceId }, include: { legalEvidence: true } })
    const retained = original.legalEvidence!.rules as { input: unknown }
    const originalInput = FinanceNativeIssueRuleInputSchema.parse(retained.input)
    const series = { ...f.series, key: randomUUID(), seriesId: randomUUID(),
      prefix: 'C/' + randomUUID().slice(0, 8).toUpperCase() + '/', kind: 'credit' as const }
    await createFinanceNativeSeries(f.prisma, f.actor, series)
    const lastCredit = await f.prisma.financeNativeEvent.findFirst({ where: { ledgerId: f.ledgerId,
      kind: 'credit.issue', operation: { legalFinalization: { document: { originalInvoiceId } } } }, orderBy: { sequence: 'desc' } })
    const input = FinanceNativeCreditCommitSchema.parse({ ...base(), originalInvoiceId,
      expectedCorrectionSequence: lastCredit?.sequence.toString() ?? '0', issuer: f.configuration.reference, seriesId: series.seriesId,
      issueDate: '2026-01-06', reason: 'Agreed full price reduction', correction: {
        correctionCase: 'agreed_price_reduction', eventDate: '2026-01-06', vatStatusUnchanged: true,
        refundOrOffsetDate: null, accountingPeriodEnd: '2026-12-31', vatPeriodEnd: null,
        retentionExtensionThrough: null, legalHold: false },
      lines: originalInput.calculation.lines.map(line => ({ lineId: line.lineId,
        netAmount: line.netAmount, quantity: '1' })) })
    const result = await f.finalized('credit', input)
    return { source: { kind: 'credit' as const, creditId: result.receipt.resultId }, result }
  }
  const remap = async (documentId: string, target: FinanceClientRef) => {
    await f.grant({ resourceType: 'finance_invoice', action: 'assign' })
    return executeFinanceNativeMutation(f.prisma, f.actor, { ...base(), documentId, expectedRevision: 1,
      target, reason: 'Reviewed display link only', reviewHash: 'a'.repeat(64) }, {
      schema: FinanceNativeAssociationRemapSchema, action: 'association.remap', prepare: async context => {
        const id = randomUUID()
        return { resultId: id, apply: async () => {
          await context.tx.financeNativeAssociation.create({ data: { id, ledgerId: f.ledgerId,
            documentId, revision: 2, bindingId: target.authorityBindingId, client: target as Prisma.InputJsonValue,
            reason: 'Reviewed display link only', operationId: context.operationId } })
        } }
      },
    })
  }
  const allocationCommand = async (invoiceId: string, source: FinanceNativeAllocationSource,
    amount = '100.00', effectiveDate = '2026-01-05') => ({ ...base(), allocationId: randomUUID(), source,
    invoiceId, money: { currency: 'GBP' as const, amount }, effectiveDate, expectedThroughSequence: await sequence(),
    disputedAmount: null })
  const reversalCommand = async (allocationId: string, effectiveDate = '2026-01-07') => ({ ...base(),
    reversalId: randomUUID(), allocationId, expectedThroughSequence: await sequence(), effectiveDate,
    reason: 'Observed full allocation reversal' })
  const refundCommand = async (source: FinanceNativeAllocationSource, amount: string,
    refundedDate = '2026-01-07') => ({ ...base(), refundId: randomUUID(), source,
    expectedThroughSequence: await sequence(), money: { currency: 'GBP' as const, amount }, refundedDate,
    evidence: { kind: 'manual' as const, sourceKey: randomUUID(), reference: 'Observed refund', attachmentId: null } })
  return { ...f, sequence, invoice, settlement, credit, remap, allocationCommand, reversalCommand, refundCommand,
    reads: createFinanceNativeReadService(f.prisma), snapshot: { ledgerId: f.ledgerId },
    allocate: (input: unknown) => allocateFinanceNativeSource(f.prisma, f.actor, input),
    reverse: (input: unknown) => reverseFinanceNativeAllocation(f.prisma, f.actor, input),
    refund: (input: unknown) => recordFinanceNativeRefund(f.prisma, f.actor, input) }
}
