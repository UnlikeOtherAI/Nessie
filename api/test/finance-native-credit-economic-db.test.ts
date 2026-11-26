import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { FinanceNativeAllocationCreateSchema, FinanceNativeAllocationReverseSchema,
  FinanceNativeRefundRecordSchema, FinanceNativeAssociationRemapSchema } from '@nessie/schemas'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceNativeCreditFixture } from './finance-native-credit-db.fixture.js'
import { executeFinanceNativeMutation } from '../src/services/finance-native-core/index.js'
import { readFinanceNativeCreditReview } from '../src/services/finance-native-credit/index.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
/** Test-only related effects exercise real candidate guards; they are not settlement/association product services. */
dbTest('allocation, full reversal and refund never replenish issued correction capacity', async t => {
  const f = await createFinanceNativeCreditFixture(); t.after(f.close)
  for (const action of ['create', 'link', 'revoke'] as const)
    await f.grant({ resourceType: 'finance_settlement', action })
  const credit = await f.recordSynthetic(f.command('10.00'))
  const allocationId = randomUUID()
  const allocated = await executeFinanceNativeMutation(f.prisma, f.actor, { contractVersion: 1,
    ledgerId: f.ledgerId, key: randomUUID(), allocationId, source: { kind: 'credit', creditId: credit.receipt.resultId },
    invoiceId: f.invoice.receipt.resultId, money: { currency: 'GBP', amount: '12.00' },
    effectiveDate: '2026-11-09', expectedThroughSequence: credit.receipt.sequence, disputedAmount: null }, {
    schema: FinanceNativeAllocationCreateSchema, action: 'allocation.create', prepare: async (context, command) => ({
      resultId: allocationId, apply: async () => {
        await context.tx.financeNativeAllocation.create({ data: { id: allocationId, ledgerId: f.ledgerId,
          creditId: credit.receipt.resultId, invoiceId: command.invoiceId, currency: command.money.currency,
          amount: command.money.amount, effectiveDate: new Date('2026-11-09T00:00:00Z'), operationId: context.operationId } })
      },
    }),
  })
  const reversalId = randomUUID()
  const reversed = await executeFinanceNativeMutation(f.prisma, f.actor, { contractVersion: 1,
    ledgerId: f.ledgerId, key: randomUUID(), reversalId, allocationId,
    expectedThroughSequence: allocated.receipt.sequence, effectiveDate: '2026-11-10', reason: 'Observed correction' }, {
    schema: FinanceNativeAllocationReverseSchema, action: 'allocation.reverse', prepare: async (context, command) => ({
      resultId: reversalId, apply: async () => {
        await context.tx.financeNativeAllocationReversal.create({ data: { id: reversalId, ledgerId: f.ledgerId,
          allocationId, effectiveDate: new Date('2026-11-10T00:00:00Z'), reason: command.reason,
          operationId: context.operationId } })
      },
    }),
  })
  const refundId = randomUUID(), sourceKey = randomUUID()
  await executeFinanceNativeMutation(f.prisma, f.actor, { contractVersion: 1, ledgerId: f.ledgerId, key: randomUUID(),
    refundId, source: { kind: 'credit', creditId: credit.receipt.resultId }, expectedThroughSequence: reversed.receipt.sequence,
    money: { currency: 'GBP', amount: '12.00' }, refundedDate: '2026-11-11',
    evidence: { kind: 'manual', sourceKey, reference: 'Synthetic observed outflow', attachmentId: null } }, {
    schema: FinanceNativeRefundRecordSchema, action: 'refund.record', prepare: async (context, command) => ({
      resultId: refundId, apply: async () => {
        await context.tx.financeNativeRefund.create({ data: { id: refundId, ledgerId: f.ledgerId,
          creditId: credit.receipt.resultId, currency: command.money.currency, amount: command.money.amount,
          refundedDate: new Date('2026-11-11T00:00:00Z'), sourceKey, evidence: command.evidence,
          operationId: context.operationId } })
      },
    }),
  })
  await f.grant({ resourceType: 'finance_invoice', action: 'view' })
  const query = { ledgerId: f.ledgerId, originalInvoiceId: f.invoice.receipt.resultId }
  const review = await readFinanceNativeCreditReview(f.prisma, f.actor, query)
  assert.equal(review.priorCredits[0]?.netAmount, '10.00')
  assert.equal(review.expectedCorrectionSequence, credit.receipt.sequence, 'money events do not advance correction CAS')
  await assert.rejects(f.recordSynthetic({ ...f.command('100.00'),
    expectedCorrectionSequence: review.expectedCorrectionSequence }), { reason: 'rules_refused' })
  const final = await f.recordSynthetic({ ...f.command('90.00'),
    expectedCorrectionSequence: review.expectedCorrectionSequence })
  assert.equal(final.replayed, false)
  assert.equal((await readFinanceNativeCreditReview(f.prisma, f.actor, query)).priorCredits[0]?.netAmount, '100.00')
})

dbTest('reviewed association and later draft names never transfer the original economic debtor or commercial evidence',
  async t => {
    const f = await createFinanceNativeCreditFixture(); t.after(f.close)
    await f.grant({ resourceType: 'finance_invoice', action: 'assign' })
    const target = { ...f.reference, nativeRecordId: 'record-2' }, associationId = randomUUID()
    await executeFinanceNativeMutation(f.prisma, f.actor, { contractVersion: 1, ledgerId: f.ledgerId,
      key: randomUUID(), documentId: f.invoice.receipt.resultId, expectedRevision: 1, target,
      reviewHash: 'a'.repeat(64), reason: 'Synthetic reviewed display association' }, {
      schema: FinanceNativeAssociationRemapSchema, action: 'association.remap', prepare: async (context, command) => ({
        resultId: associationId, apply: async () => {
          await context.tx.financeNativeAssociation.create({ data: { id: associationId, ledgerId: f.ledgerId,
            documentId: command.documentId, revision: 2, bindingId: target.authorityBindingId, client: target,
            reason: command.reason, operationId: context.operationId } })
        },
      }),
    })
    await f.drafts.save(f.actor, { ...f.draft.request, key: randomUUID(), expectedRevision: 1,
      content: { ...f.draft.request.content, billTo: { ...f.draft.request.content.billTo,
        commercial: { ...f.draft.request.content.billTo.commercial,
          legalName: { value: 'Later draft name', source: { kind: 'entered' } } } } } })
    const credit = await f.recordSynthetic(f.command())
    const row = await f.prisma.financeNativeDocument.findFirstOrThrow({ where: { id: credit.receipt.resultId },
      include: { associations: true } })
    assert.deepEqual(row.economicDebtor, f.reference)
    assert.deepEqual(row.associations[0]?.client, f.reference)
    assert.equal((row.content as { billTo: { commercial: { legalName: { value: string } } } })
      .billTo.commercial.legalName.value, 'Fixture Debtor Ltd')
  })

dbTest('backdating a supported current correction refuses an invalid earlier tax-component prefix without a number', async t => {
  const f = await createFinanceNativeCreditFixture('GB', '0.07'); t.after(f.close)
  const first = f.command('0.02')
  first.issueDate = '2026-11-10'; first.correction.eventDate = '2026-11-10'
  const prior = await f.recordSynthetic(first)
  const command = { ...f.command('0.03'), expectedCorrectionSequence: prior.receipt.sequence }
  const saved = structuredClone(command)
  await assert.rejects(f.recordSynthetic(command), { reason: 'rules_refused' })
  assert.deepEqual(command, saved)
  assert.equal((await f.prisma.financeNativeSeries.findFirstOrThrow({
    where: { id: f.creditSeries.seriesId } })).nextNumber, 2n)
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId, key: command.key } }), 0)
  const sameDay = { ...command, issueDate: '2026-11-10',
    correction: { ...command.correction, eventDate: '2026-11-10' } }
  assert.equal((await f.recordSynthetic(sameDay)).replayed, false)
})
