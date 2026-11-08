import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { FinanceNativeCreditCommitSchema } from '@nessie/schemas/finance-native-operations'
import { FinanceNativeIssueRuleInputSchema, type FinanceNativeIssueRuleInput } from '@nessie/schemas/finance-native-rules'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { draftEntered } from './finance-drafts-fixture.js'
import { createFinanceNativeCoreFixture } from './finance-native-core-fixture.js'
import { configureFinanceNativeIssuer, createFinanceNativeSeries, executeFinanceNativeMutation,
  financeNativeRuleContext, prepareFinanceNativeCorrectionEvidence, readFinanceNativeCorrectionState,
  persistFinanceNativeDocumentEvidence, type FinanceNativeTransaction } from '../src/services/finance-native-core/index.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
dbTest('GB credit retains original issuer particulars/input/hold after a new issuer version and recovers once', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close); await f.initialize()
  await f.grant({ resourceType: 'finance_invoice', action: 'create' })
  await f.grant({ resourceType: 'finance_credit', action: 'create' })
  const draft = await f.saveDraft(); const issued = await f.issue(draft.command)
  const original = await f.prisma.financeNativeDocument.findFirstOrThrow({
    where: { ledgerId: f.ledgerId, id: issued.receipt.resultId }, include: { legalEvidence: true } })
  assert.ok(original.legalEvidence)
  const rules = original.legalEvidence.rules as { input: unknown }
  const originalInput = FinanceNativeIssueRuleInputSchema.parse(rules.input)
  const reference = { ...f.configuration.reference, configurationVersion: 2 }
  await configureFinanceNativeIssuer(f.prisma, f.actor, { ...f.setup, key: randomUUID(),
    expectedConfigurationVersion: 1,
    configuration: { ...f.configuration, reference },
    commercialProfile: { ...f.commercialProfile, issuerContact: 'new-contact@fixture.invalid' } })
  const series = { ...f.series, key: randomUUID(), seriesId: randomUUID(), issuer: reference,
    prefix: 'C/', kind: 'credit' as const }
  await createFinanceNativeSeries(f.prisma, f.actor, series)
  const command = { contractVersion: 1 as const, ledgerId: f.ledgerId, key: randomUUID(),
    originalInvoiceId: original.id, expectedCorrectionSequence: '0', issuer: reference, seriesId: series.seriesId,
    issueDate: '2026-11-09', reason: 'Agreed reduction',
    correction: { correctionCase: 'agreed_price_reduction', eventDate: '2026-11-09', vatStatusUnchanged: true,
      refundOrOffsetDate: null, accountingPeriodEnd: '2026-12-31', vatPeriodEnd: null,
      retentionExtensionThrough: null, legalHold: false },
    lines: [{ lineId: 'line-1', netAmount: '10.00', quantity: '1' }] }
  const writer = { action: 'credit.issue' as const, schema: FinanceNativeCreditCommitSchema,
    prepare: async (context: FinanceNativeTransaction,
      parsed: ReturnType<typeof FinanceNativeCreditCommitSchema.parse>) => {
      const id = randomUUID()
      const evidence = await prepareFinanceNativeCorrectionEvidence(context, id, { contractVersion: 1,
        context: financeNativeRuleContext(context), original: originalInput,
        originalDocument: { id: original.id, revision: 1, number: original.number, issueDate: '2026-11-08' },
        ...parsed.correction, reason: parsed.reason, issueDate: parsed.issueDate,
        priorCredits: await readFinanceNativeCorrectionState(context, original.id),
        lines: parsed.lines,
        numbering: { seriesId: parsed.seriesId, issuerId: f.issuerId, policy: series.numberingPolicy } })
      assert.equal(evidence.rules.kind, 'credit')
      if (evidence.rules.kind !== 'credit') throw Error('Expected credit evidence')
      const result = evidence.rules.result
      const calculation: FinanceNativeIssueRuleInput['calculation'] = { ...originalInput.calculation, lines: result.lines,
        netAmount: result.netAmount, taxAmount: result.taxAmount, grossAmount: result.grossAmount }
      const content = { ...originalInput.draft, issueDate: draftEntered(parsed.issueDate),
        lines: originalInput.draft.lines.map(line => ({ ...line, unitPrice: draftEntered('10.00') })) }
      return { resultId: id, apply: async () => {
        await context.tx.financeNativeDocument.create({ data: { id, ledgerId: f.ledgerId, issuerId: f.issuerId,
          issuerVersion: 2, kind: 'credit', seriesId: parsed.seriesId, originalInvoiceId: original.id,
          reason: parsed.reason, debtorBindingId: f.reference.authorityBindingId,
          economicDebtor: original.economicDebtor as Prisma.InputJsonValue,
          issueDate: new Date('2026-11-09T00:00:00Z'), dueDate: original.dueDate,
          currency: calculation.currency, netAmount: calculation.netAmount, taxAmount: calculation.taxAmount,
          grossAmount: calculation.grossAmount, content: content as Prisma.InputJsonValue,
          calculation: calculation as Prisma.InputJsonValue, policies: original.policies as Prisma.InputJsonValue,
          evidenceHash: evidence.evidenceHash, operationId: context.operationId } })
        for (const line of calculation.lines) {
          await context.tx.financeNativeDocumentComponent.create({ data: { ledgerId: f.ledgerId,
            documentId: id, lineId: line.lineId, kind: 'net', componentId: '', amount: line.netAmount } })
          for (const tax of line.taxComponents) await context.tx.financeNativeDocumentComponent.create({
            data: { ledgerId: f.ledgerId, documentId: id, lineId: line.lineId,
              kind: 'tax', componentId: tax.componentId, amount: tax.amount } })
        }
        await context.tx.financeNativeAssociation.create({ data: { id: randomUUID(), ledgerId: f.ledgerId,
          documentId: id, revision: 1, bindingId: f.reference.authorityBindingId,
          client: original.economicDebtor as Prisma.InputJsonValue, reason: 'Original economic debtor',
          operationId: context.operationId } })
        await persistFinanceNativeDocumentEvidence(context, evidence)
      } }
    } }
  const correction = await executeFinanceNativeMutation(f.prisma, f.actor, command, writer)
  await assert.rejects(executeFinanceNativeMutation(f.prisma, f.actor, { ...command,
    correction: { ...command.correction, legalHold: true } }, writer), { reason: 'operation_collision' })
  await assert.rejects(executeFinanceNativeMutation(f.prisma, f.actor, { ...command, key: randomUUID() }, writer),
    { reason: 'stale_correction' })
  const evidence = await f.prisma.financeNativeDocumentEvidence.findFirstOrThrow({
    where: { ledgerId: f.ledgerId, documentId: correction.receipt.resultId } })
  assert.equal(evidence.legalHold, true, 'original hold survives a corrective false value')
  assert.equal(evidence.minimumRetainThrough.toISOString().slice(0, 10), '2032-12-31')
  const snapshot = evidence.rules as { input: { original: typeof originalInput } }
  assert.deepEqual(snapshot.input.original, originalInput)
  assert.equal(snapshot.input.original.facts.issuerContact, 'accounts@fixture.invalid')
  assert.deepEqual((await executeFinanceNativeMutation(f.prisma, f.actor, command, writer)).receipt, correction.receipt)
  assert.equal(await f.prisma.financeNativeDocument.count({ where: { ledgerId: f.ledgerId,
    originalInvoiceId: original.id } }), 1)
})
