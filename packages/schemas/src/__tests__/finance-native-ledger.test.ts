import assert from 'node:assert/strict'
import test from 'node:test'
import { FinanceNativeIssuerConfigureSchema, FinanceNativeReceiptSchema, FinanceNativeEventPageSchema,
  FinanceNativeSeriesCreateSchema } from '../finance-native-ledger.js'
import { FinanceNativeCalculationSchema, FinanceNativeInvoiceIssueSchema, FinanceNativeCreditIssueSchema,
  FinanceNativeInvoiceBalanceSchema } from '../finance-native-ledger-documents.js'
import { FinanceNativeAllocationCreateSchema, FinanceNativeRefundRecordSchema,
  FinanceNativeSourceCapacitySchema, FinanceNativeSettlementRecordSchema } from '../finance-native-ledger-settlements.js'

const id = '00000000-0000-4000-8000-000000000001'
const other = '00000000-0000-4000-8000-000000000002'
const base = { contractVersion: 1, key: id, ledgerId: id }
const issuer = { organizationId: id, teamId: id, issuerId: id, configurationVersion: 1 }
const reference = { organizationId: id, teamId: id, provider: 'deepcrm', authorityBindingId: id,
  nativeObjectId: 'business', nativeRecordId: 'debtor' }
const money = (amount: string, currency = 'GBP') => ({ currency, amount })
const calculation = { policyVersion: 'finance-line-half-up-v1', currencyCatalogueVersion: 'finance-currencies-v1',
  currency: 'GBP', precision: 2, netAmount: '100', taxAmount: '20', grossAmount: '120',
  lines: [{ lineId: 'line', netAmount: '100', grossAmount: '120', taxComponents: [{ componentId: 'vat', amount: '20' }] }] }

test('native commands are strict intent and cannot carry actor, role, authority or verification shortcuts', () => {
  const issue = { ...base, draftId: id, expectedDraftRevision: 1, expectedDraftHash: 'a'.repeat(64), issuer, seriesId: id }
  assert.ok(FinanceNativeInvoiceIssueSchema.safeParse(issue).success)
  for (const patch of [{ actor: { humanSubject: 'someone' } }, { verified: true }, { admin: true },
    { financeBooksId: id }, { expectedDraftRevision: 0 }, { expectedDraftHash: 'unchecked' }])
    assert.equal(FinanceNativeInvoiceIssueSchema.safeParse({ ...issue, ...patch }).success, false)
  assert.equal(FinanceNativeCreditIssueSchema.safeParse({ ...base, originalInvoiceId: id,
    expectedCorrectionSequence: '0', issuer, seriesId: id, issueDate: '2026-02-30', reason: 'Correction',
    lines: [{ lineId: 'line', netAmount: '1' }] }).success, false)
})

test('issuer configuration appends versions; series use exact bigint text and distinct document kinds', () => {
  const configuration = { schemaVersion: 1, reference: issuer, business: { registrations: [], taxRegistrations: [] },
    issuingCountryCode: null, defaultCurrencyCode: null, ruleset: null, retentionPolicy: null }
  assert.ok(FinanceNativeIssuerConfigureSchema.safeParse({ ...base,
    expectedConfigurationVersion: 0, configuration }).success)
  assert.equal(FinanceNativeIssuerConfigureSchema.safeParse({ ...base,
    expectedConfigurationVersion: 1, configuration }).success,
    false, 'configuration readiness and issue admission remain independent')
  const series = { ...base, seriesId: id, issuer, kind: 'invoice', prefix: 'INV/', firstNumber: '1',
    numberingPolicy: { id: 'fixture', version: '1' } }
  assert.ok(FinanceNativeSeriesCreateSchema.safeParse(series).success)
  for (const patch of [{ firstNumber: 1 }, { firstNumber: '9223372036854775808' }, { kind: 'settlement' }])
    assert.equal(FinanceNativeSeriesCreateSchema.safeParse({ ...series, ...patch }).success, false)
})

test('accepted amounts conserve every line and total, reject precision drift and malformed money without throwing', () => {
  assert.ok(FinanceNativeCalculationSchema.safeParse(calculation).success)
  for (const patch of [{ grossAmount: '121' }, { taxAmount: '20.001' }, { netAmount: 'NaN' }, { netAmount: '1e2' },
    { precision: 3 }, { lines: [...calculation.lines, ...calculation.lines] },
    { lines: [{ ...calculation.lines[0], grossAmount: '119' }] },
    { lines: [{ ...calculation.lines[0], taxComponents: [{ componentId: 'vat', amount: '10' },
      { componentId: 'vat', amount: '10' }] }] }])
    assert.equal(FinanceNativeCalculationSchema.safeParse({ ...calculation, ...patch }).success, false)
})

test('settlement keeps payer separate; typed allocation/refund sources cannot masquerade as invoices', () => {
  const evidence = { kind: 'manual', sourceKey: id, reference: 'Observed transfer', attachmentId: null }
  const receipt = { ...base, settlementId: id, issuer, debtor: reference,
    payer: { reference: { ...reference, nativeRecordId: 'third-party' }, description: 'Third-party payer' },
    money: money('150'), receivedDate: '2026-11-08', evidence }
  assert.ok(FinanceNativeSettlementRecordSchema.safeParse(receipt).success)
  const allocate = { ...base, allocationId: id, source: { kind: 'settlement', settlementId: id }, invoiceId: other,
    money: money('120'), effectiveDate: '2026-11-08', expectedThroughSequence: '4', disputedAmount: null }
  assert.ok(FinanceNativeAllocationCreateSchema.safeParse(allocate).success)
  for (const patch of [{ money: money('0') }, { money: money('-1') }, { money: money('1.001') },
    { source: { kind: 'invoice', invoiceId: id } }, { source: { kind: 'credit', creditId: id, settlementId: id } },
    { disputedAmount: money('121') }, { disputedAmount: money('1', 'EUR') }])
    assert.equal(FinanceNativeAllocationCreateSchema.safeParse({ ...allocate, ...patch }).success, false)
  assert.equal(FinanceNativeRefundRecordSchema.safeParse({ ...base, refundId: id,
    source: { kind: 'credit', creditId: id }, expectedThroughSequence: '4', money: money('50'),
    refundedDate: '2026-11-08', evidence, executePayment: true }).success, false)
})

test('balance and reusable-source DTOs do not count a refund as a second invoice reduction', () => {
  const balance = { invoiceId: id, throughSequence: '5', gross: money('120'), activePayments: money('50'),
    activeCredits: money('20'), outstanding: money('50'), basis: 'complete_native_ledger' }
  assert.ok(FinanceNativeInvoiceBalanceSchema.safeParse(balance).success)
  assert.equal(FinanceNativeInvoiceBalanceSchema.safeParse({ ...balance, outstanding: money('30') }).success, false)
  const capacity = { source: { kind: 'settlement', settlementId: id }, throughSequence: '5', original: money('150'),
    activeAllocated: money('120'), recordedRefunds: money('10'), available: money('20') }
  assert.ok(FinanceNativeSourceCapacitySchema.safeParse(capacity).success)
  assert.equal(FinanceNativeSourceCapacitySchema.safeParse({ ...capacity, available: money('30') }).success, false)
  for (const field of ['original', 'activeAllocated', 'recordedRefunds', 'available'])
    for (const amount of ['NaN', '1e2', '1,20', '1.001', '-1', 'invalid'])
      assert.equal(FinanceNativeSourceCapacitySchema.safeParse({ ...capacity, [field]: money(amount) }).success, false)
})

test('committed receipts retain only stable attribution and pages pin ordered commit sequence', () => {
  const receipt = { id, ledgerId: id, key: id, contractVersion: 1, action: 'invoice.issue', inputHash: 'a'.repeat(64),
    resultId: id, actor: { humanSubject: 'uoa-stable-subject', agentId: null }, outcome: 'committed', sequence: '4',
    knownAt: '2026-11-08T10:00:00.000Z', effectiveAt: '2026-11-08T00:00:00.000Z' }
  assert.ok(FinanceNativeReceiptSchema.safeParse(receipt).success)
  for (const actor of [{ ...receipt.actor, email: 'copied@example.test' }, { agentId: id }, { humanSubject: '', agentId: null }])
    assert.equal(FinanceNativeReceiptSchema.safeParse({ ...receipt, actor }).success, false)
  const event = { ledgerId: id, sequence: '4', operationId: id, kind: 'invoice.issue', entityId: id,
    knownAt: receipt.knownAt, effectiveAt: receipt.effectiveAt }
  const page = { ledgerId: id, events: [event], throughSequence: '4', nextAfterSequence: null, coverage: 'exhausted' }
  assert.ok(FinanceNativeEventPageSchema.safeParse(page).success)
  for (const events of [[event, event], [{ ...event, sequence: '5' }], [{ ...event, ledgerId: other }]])
    assert.equal(FinanceNativeEventPageSchema.safeParse({ ...page, events }).success, false)
})
