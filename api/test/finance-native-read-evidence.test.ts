import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { FinanceDraftContentSchema } from '@nessie/schemas'
import { FinanceNativeDocumentEvidenceSchema } from '@nessie/schemas/finance-native-operations'
import type { FinanceNativeCorrectionRuleInput } from '@nessie/schemas/finance-native-rules'
import { evaluateFinanceNativeCorrectionRules } from '../src/services/finance-native-rules/index.js'
import { verifyFinanceNativeDocumentEvidence } from '../src/services/finance-native-core/evidence.js'
import { calculateFinanceLineCredit } from '../src/services/finance-money/credit.js'
import { nativeReadIssuer, nativeReadCommercialContent, nativeReadIssueEvidence,
  nativeReadCreditEvidence, assertNativeReadAmounts } from './finance-native-read-evidence.fixture.js'

const entered = <T>(value: T) => ({ value, source: { kind: 'entered' as const } })
const seed = (net = '100', registered = true, currency = 'GBP') => {
  const issuer = nativeReadIssuer({ organizationId: randomUUID(), teamId: randomUUID(),
    issuerId: randomUUID(), configurationVersion: 1 }, registered)
  const reference = { organizationId: issuer.configuration.reference.organizationId,
    teamId: issuer.configuration.reference.teamId, provider: 'deepcrm', authorityBindingId: randomUUID(),
    nativeObjectId: 'business', nativeRecordId: 'synthetic-debtor' }
  const content = nativeReadCommercialContent(FinanceDraftContentSchema.parse({ schemaVersion: 1,
    billTo: { role: 'business', reference, commercial: { legalName: entered('Accepted historical debtor') } },
    serviceLocation: null, deliveryContact: null, payer: null, issuerIntent: {}, currency: entered(currency),
    issueDate: null, dueDate: null, terms: null, evidence: [], lines: [{ lineId: 'line-1',
      description: entered('Completed synthetic services'), quantity: entered('1'), unitPrice: entered(net),
      discountPercent: entered('0'), tax: entered({ mode: 'none' }) }] }), '2026-11-08', registered, currency)
  const evidence = nativeReadIssueEvidence(issuer, content, randomUUID(), randomUUID(), randomUUID(), randomUUID())
  assert.equal(evidence.rules.kind, 'invoice')
  if (evidence.rules.kind !== 'invoice') throw Error('Expected invoice')
  const input = evidence.rules.input
  const correction = (netAmount = net): FinanceNativeCorrectionRuleInput => ({ contractVersion: 1,
    context: { ...input.context, operationId: randomUUID() }, original: input,
    originalDocument: { id: evidence.documentId, revision: 1, number: 'I/1', issueDate: '2026-11-08' },
    correctionCase: 'agreed_price_reduction', reason: 'Recorded correction', eventDate: '2026-11-08',
    issueDate: '2026-11-08', vatStatusUnchanged: true, refundOrOffsetDate: null,
    accountingPeriodEnd: '2026-12-31', vatPeriodEnd: null, retentionExtensionThrough: null, legalHold: false,
    priorCredits: input.calculation.lines.map(line => ({ lineId: line.lineId, netAmount: '0',
      taxComponents: line.taxComponents.map(tax => ({ componentId: tax.componentId, amount: '0' })) })),
    lines: [{ lineId: 'line-1', quantity: '1', netAmount }], numbering: { ...input.numbering, seriesId: randomUUID() } })
  return { issuer, evidence, input, correction }
}

test('raw seeds retain the actual supported commercial input/result, profile, hash, hold and preparation boundary', () => {
  const f = seed()
  assert.deepEqual(verifyFinanceNativeDocumentEvidence(f.evidence), f.evidence)
  for (const [key, value] of Object.entries(f.issuer.commercialProfile))
    assert.deepEqual(f.input.facts[key as keyof typeof f.input.facts], value)
  assert.equal(Object.keys(f.issuer.commercialProfile).length, 11)
  assert.ok(f.input.facts.ukTaxPointBasis?.evidenceReference)
  assert.equal(f.evidence.minimumRetainThrough, '2032-12-31')
  assert.equal(f.evidence.legalHold, true)
  assert.deepEqual(f.evidence.preparation, { kind: 'accepted_commercial_content', customerAvailability: 'not_evidenced' })
  assert.deepEqual(assertNativeReadAmounts(f.evidence, ['100', '20.00', '120']), f.input.calculation)
  const altered = structuredClone(f.evidence); altered.minimumRetainThrough = '2032-12-30'
  assert.throws(() => verifyFinanceNativeDocumentEvidence(altered), { reason: 'evidence_mismatch' })
  assert.equal(FinanceNativeDocumentEvidenceSchema.safeParse({ ...f.evidence,
    preparation: { kind: 'accepted_commercial_content', customerAvailability: 'delivered' } }).success, false)
})

test('a non-VAT issuer supports EUR without invented local VAT FX or mixed-currency totals', () => {
  const f = seed('100', false, 'EUR')
  assert.deepEqual(assertNativeReadAmounts(f.evidence, ['100.00', '0.00', '100.00']), f.input.calculation)
  assert.equal(f.input.facts.vatStatus, 'non_registered')
  assert.equal(f.input.facts.taxTreatment, 'non_registered_domestic')
  assert.equal(f.input.facts.ukTaxPointBasis, null)
  assert.equal(f.input.facts.localTaxFx, null)
  assert.deepEqual(f.input.calculation.lines[0]?.taxComponents, [])
})

test('supported partial corrections preserve complete original evidence and inherit retention/hold', () => {
  const f = seed('0.15'), command = f.correction('0.05'), before = structuredClone(command)
  const first = nativeReadCreditEvidence(command, randomUUID(), f.evidence)
  assert.deepEqual(command, before)
  assert.deepEqual(verifyFinanceNativeDocumentEvidence(first), first)
  assertNativeReadAmounts(first, ['0.05', '0.01', '0.06'])
  assert.equal(first.minimumRetainThrough, f.evidence.minimumRetainThrough)
  assert.equal(first.legalHold, true)
  if (first.rules.kind !== 'credit') throw Error('Expected credit')
  assert.deepEqual(first.rules.input.original, f.input)
  assert.equal(first.rules.result.taxRecognitionPeriodPending, true)
  assert.equal(first.rules.result.recognition, 'requires_refund_or_offset')
  assert.equal(first.preparation.customerAvailability, 'not_evidenced')
})

// Independent integer oracle: whole-penny cumulative tax is nearest integer, ties away from zero.
// It deliberately does not call the production money helpers or the country evaluator.
const cumulativeTax = (tax: bigint, corrected: bigint, original: bigint) => {
  const quotient = tax * corrected / original
  const remainder = tax * corrected % original
  return quotient + (remainder * 2n >= original ? 1n : 0n)
}
test('the exact generic rounding oracle survives while unsupported tiny country partials remain refused', () => {
  const f = seed('0.03'), input = f.correction('0.01'), before = structuredClone(input)
  const refused = evaluateFinanceNativeCorrectionRules(input)
  assert.equal(refused.status, 'refused')
  if (refused.status !== 'refused') throw Error('Tiny country correction must remain unsupported')
  assert.ok(refused.failures.some(failure => failure.code === 'correction_rounding_unsupported'))
  assert.deepEqual(input, before)
  const originalLine = f.input.calculation.lines[0]!
  let creditedNet = '0', creditedTax = originalLine.taxComponents.map(tax => ({ ...tax, amount: '0' }))
  let previousTax = 0n
  const increments: bigint[] = []
  for (const corrected of [1n, 2n, 3n]) {
    const expected = cumulativeTax(1n, corrected, 3n)
    const result = calculateFinanceLineCredit({ policyVersion: 'finance-line-half-up-v1', currency: 'GBP',
      originalLine, creditedNetAmount: creditedNet, creditedTaxComponents: creditedTax, netAmount: '0.01' })
    const pennies = result.line.taxComponents[0]!.amount.replace('.', '')
    assert.equal(BigInt(pennies), expected - previousTax)
    increments.push(expected - previousTax)
    previousTax = expected; creditedNet = result.cumulativeNetAmount; creditedTax = result.cumulativeTaxComponents
  }
  assert.deepEqual(increments, [0n, 1n, 0n])
  assert.equal(previousTax, 1n)
  const full = evaluateFinanceNativeCorrectionRules(f.correction('0.03'))
  assert.equal(full.status, 'accepted', 'the exact full original remains supported')
})
