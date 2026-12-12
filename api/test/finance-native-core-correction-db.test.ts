import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { prepareNumberedFinanceCredit } from '../src/services/finance-native-credit/index.js'
import { FinanceNativeIssueRuleInputSchema } from '@nessie/schemas/finance-native-rules'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceNativeCoreFixture } from './finance-native-core-fixture.js'
import { configureFinanceNativeIssuer, createFinanceNativeSeries } from '../src/services/finance-native-core/index.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
dbTest('GB credit retains original issuer particulars/input/hold after a new issuer version and recovers once', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close); await f.initialize()
  await f.grant({ resourceType: 'finance_invoice', action: 'create' })
  await f.grant({ resourceType: 'finance_credit', action: 'create' })
  for (const resourceType of ['finance_invoice', 'finance_credit'] as const)
    await f.grant({ resourceType, action: 'view' })
  const draft = await f.saveDraft(); const issued = await f.finalized('invoice',draft.command)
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
  const correction = await f.finalized('credit',command)
  await assert.rejects(prepareNumberedFinanceCredit(f.prisma, f.actor, { ...command,
    correction: { ...command.correction, legalHold: true } }, { crm: f.serviceDeps }), { reason: 'operation_collision' })
  await assert.rejects(prepareNumberedFinanceCredit(f.prisma, f.actor, { ...command, key: randomUUID() },
    { crm: f.serviceDeps }), { reason: 'stale_correction' })
  const evidence = await f.prisma.financeNativeDocumentEvidence.findFirstOrThrow({
    where: { ledgerId: f.ledgerId, documentId: correction.receipt.resultId } })
  assert.equal(evidence.legalHold, true, 'original hold survives a corrective false value')
  assert.equal(evidence.minimumRetainThrough.toISOString().slice(0, 10), '2032-12-31')
  const snapshot = evidence.rules as { input: { original: typeof originalInput } }
  assert.deepEqual(snapshot.input.original, originalInput)
  assert.equal(snapshot.input.original.facts.issuerContact, 'accounts@fixture.invalid')
  assert.deepEqual((await f.lifecycle.finalize(f.actor, correction.command)).receipt, correction.receipt)
  assert.equal(await f.prisma.financeNativeDocument.count({ where: { ledgerId: f.ledgerId,
    originalInvoiceId: original.id } }), 1)
})
