import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { FinanceNativeDisputeRecordCommandSchema, FinanceNativeDisputeResolveCommandSchema,
  FinanceNativeDisputeCoverageSchema, FinanceNativeDisputePrefixSchema } from '../finance-native-disputes.js'

const record = () => ({ contractVersion: 1, ledgerId: randomUUID(), key: randomUUID(), disputeId: randomUUID(),
  invoiceId: randomUUID(), invoiceEvidenceHash: 'a'.repeat(64), expectedThroughSequence: '3', effectiveDate: '2026-11-08',
  reason: 'Nesouhlas s rozsahem služby', evidence: { kind: 'human_recorded_statement', reference: 'Telefonát 8. listopadu' },
  components: [{ lineId: 'line', kind: 'net', componentId: '', money: { currency: 'GBP', amount: '10.01' } }] })
test('strict dispute statement keeps original components, exact money and multilingual evidence', () => {
  const input = record()
  assert.deepEqual(FinanceNativeDisputeRecordCommandSchema.parse(input), input)
  for (const extra of [{ authority: true }, { humanSubject: randomUUID() }, { customerNotified: true },
    { attachmentId: randomUUID() }, { bankPaymentId: randomUUID() }])
    assert.equal(FinanceNativeDisputeRecordCommandSchema.safeParse({ ...input, ...extra }).success, false)
  for (const money of [{ currency: 'GBP', amount: 10 }, { currency: 'GBP', amount: '0' },
    { currency: 'GBP', amount: '-1' }, { currency: 'GBP', amount: '1.001' }, { currency: 'JPY', amount: '1.1' }])
    assert.equal(FinanceNativeDisputeRecordCommandSchema.safeParse({ ...input,
      components: [{ ...input.components[0], money }] }).success, false)
})
test('duplicate, mixed-currency, missing component identity and impossible dates refuse', () => {
  const input = record(), component = input.components[0]!
  for (const components of [[], [component, component], [{ ...component, kind: 'tax' }],
    [{ ...component, componentId: 'vat' }], [component, { ...component, kind: 'tax', componentId: 'vat',
      money: { currency: 'EUR', amount: '1' } }]])
    assert.equal(FinanceNativeDisputeRecordCommandSchema.safeParse({ ...input, components }).success, false)
  for (const effectiveDate of ['2026-02-30', '2026-13-01', '2026-11-08T00:00:00Z'])
    assert.equal(FinanceNativeDisputeRecordCommandSchema.safeParse({ ...input, effectiveDate }).success, false)
  assert.equal(FinanceNativeDisputeRecordCommandSchema.safeParse({ ...input,
    evidence: { ...input.evidence, attachmentId: randomUUID() } }).success, false)
})
test('resolution requires the original immutable invoice hash and exact reviewed prefix', () => {
  const input = { contractVersion: 1, key: randomUUID(), ledgerId: randomUUID(), resolutionId: randomUUID(),
    invoiceId: randomUUID(), disputeId: randomUUID(), invoiceEvidenceHash: 'b'.repeat(64),
    expectedThroughSequence: '4', effectiveDate: '2026-11-08', reason: 'Vyřešeno po kontrole',
    evidence: { kind: 'human_recorded_statement', reference: 'Reviewed record' } }
  assert.deepEqual(FinanceNativeDisputeResolveCommandSchema.parse(input), input)
  for (const patch of [{ invoiceEvidenceHash: undefined }, { expectedThroughSequence: '0' },
    { expectedThroughSequence: '4\n' }, { resolvedAmount: '1' }, { eraseHistory: true }])
    assert.equal(FinanceNativeDisputeResolveCommandSchema.safeParse({ ...input, ...patch }).success, false)
})
test('complete zero coverage cannot claim external completeness or omit its installed protocol and exact boundary', () => {
  const coverage = { protocol: 'native-disputes-v1', ledgerId: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(),
    state: 'complete', scope: 'recorded_native_only', origin: 'native_ledger_genesis', throughSequence: '0',
    knownThrough: '2026-11-08T10:00:00.000Z', effectiveThrough: '2026-11-08T10:00:00.000Z',
    externalDisputes: 'not_assessed', unrecordedDisputes: 'not_assessed', commitment: 'c'.repeat(64) }
  assert.deepEqual(FinanceNativeDisputeCoverageSchema.parse(coverage), coverage)
  for (const patch of [{ protocol: undefined }, { scope: 'all_disputes' }, { externalDisputes: 'complete' },
    { unrecordedDisputes: 'zero' }, { throughSequence: undefined }, { knownThrough: '2026-11-08' }])
    assert.equal(FinanceNativeDisputeCoverageSchema.safeParse({ ...coverage, ...patch }).success, false)
  const empty = { coverage, invoiceIds: [], history: [], invoices: [] }
  assert.equal(FinanceNativeDisputePrefixSchema.safeParse(empty).success, true)
  assert.equal(FinanceNativeDisputePrefixSchema.safeParse({ coverage: { ...coverage, throughSequence: 'invalid' },
    invoiceIds: [], history: [], invoices: [] }).success, false)
  assert.equal(FinanceNativeDisputePrefixSchema.safeParse({ coverage: { ...coverage, throughSequence: '1' },
    invoiceIds: [randomUUID()], history: [], invoices: [] }).success, false)
})
