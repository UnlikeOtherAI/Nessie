import assert from 'node:assert/strict'
import test from 'node:test'
import { FinanceNativeCreditCommitSchema } from '@nessie/schemas/finance-native-operations'
import { creditOriginalInput, creditCorrectionInput, acceptedCredit } from './finance-native-credit.fixture.js'
import { addCreditState, assertFinanceNativeCreditHistoricalPrefixes, assertCreditPrefix, emptyCreditState }
  from '../src/services/finance-native-credit/history.js'
import { calculateFinanceInvoice } from '../src/services/finance-money/invoice.js'
import { evaluateFinanceNativeIssueRules } from '../src/services/finance-native-rules/index.js'
import { financeNativeCreditContent } from '../src/services/finance-native-credit/document.js'

for (const country of ['GB', 'CZ'] as const)
  test(country + ' full/partial prefixes preserve exact cumulative issued components independent of money usage', () => {
    const original = creditOriginalInput('100', country)
    const first = creditCorrectionInput(original, '10.00')
    const calculation = acceptedCredit(first)
    const prior = addCreditState(original.calculation, first.priorCredits, calculation)
    const last = { ...creditCorrectionInput(original, '90.00'), priorCredits: prior }
    const final = acceptedCredit(last)
    assert.doesNotThrow(() => assertFinanceNativeCreditHistoricalPrefixes(original,
      [{ issueDate: '2026-11-09', calculation }], { issueDate: '2026-11-10', calculation: final }))
    assertCreditPrefix(original, addCreditState(original.calculation, prior, final))
    const before = structuredClone(original)
    const content = financeNativeCreditContent(original.draft, '2026-11-10', ['line-1'])
    assert.deepEqual(original, before)
    assert.deepEqual(content.billTo.reference, original.draft.billTo.reference)
    assert.deepEqual(content.lines[0]?.unitPrice, original.draft.lines[0]?.unitPrice,
      'original unit price remains historical evidence; the reduction is in the accepted calculation')
    assert.equal(content.issueDate?.value, '2026-11-10')
  })

test('a backdated correction can fit current totals yet violate an affected effective component prefix', () => {
  const original = creditOriginalInput('0.07')
  const priorInput = { ...creditCorrectionInput(original, '0.02'), eventDate: '2026-11-10', issueDate: '2026-11-10' }
  const priorCalculation = acceptedCredit(priorInput)
  const candidateInput = { ...creditCorrectionInput(original, '0.03'),
    priorCredits: addCreditState(original.calculation, priorInput.priorCredits, priorCalculation) }
  const candidate = acceptedCredit(candidateInput)
  assert.equal(candidate.taxAmount, '0.01', 'the current reviewed reduction is supported')
  assert.doesNotThrow(() => assertCreditPrefix(original,
    addCreditState(original.calculation, candidateInput.priorCredits, candidate)))
  assert.throws(() => assertFinanceNativeCreditHistoricalPrefixes(original,
    [{ issueDate: '2026-11-10', calculation: priorCalculation }], { issueDate: '2026-11-09', calculation: candidate }),
  { reason: 'rules_refused' })
  assert.doesNotThrow(() => assertFinanceNativeCreditHistoricalPrefixes(original,
    [{ issueDate: '2026-11-10', calculation: priorCalculation }], { issueDate: '2026-11-10', calculation: candidate }),
  'all effects on one date share the same effective boundary')
})

test('unknown lines/components and over-capacity history refuse without changing caller state', () => {
  const original = creditOriginalInput(), state = emptyCreditState(original.calculation)
  const calculation = acceptedCredit(creditCorrectionInput(original, '100.00'))
  const before = structuredClone(state)
  const full = addCreditState(original.calculation, state, calculation)
  assert.deepEqual(state, before)
  assert.throws(() => assertCreditPrefix(original, addCreditState(original.calculation, full, calculation)),
    { reason: 'rules_refused' })
  assert.throws(() => addCreditState(original.calculation, state, { ...calculation,
    lines: [{ ...calculation.lines[0]!, lineId: 'foreign-line' }] }), { reason: 'evidence_mismatch' })
  assert.throws(() => addCreditState(original.calculation, state, { ...calculation,
    lines: [{ ...calculation.lines[0]!, taxComponents: [{ componentId: 'foreign-tax', amount: '20.00' }] }] }),
  { reason: 'evidence_mismatch' })
  assert.throws(() => financeNativeCreditContent(original.draft, '2026-11-09', ['foreign-line']),
    { reason: 'evidence_mismatch' })
})

test('strict credit intent commits correction/quantity facts and refuses invented recipient effort or authority', () => {
  const original = creditOriginalInput(), input = creditCorrectionInput(original, '10.00')
  const command = { contractVersion: 1, ledgerId: original.context.organizationId, key: original.context.operationId,
    originalInvoiceId: input.originalDocument.id, expectedCorrectionSequence: '0', issuer: original.issuer.reference,
    seriesId: input.numbering.seriesId, issueDate: input.issueDate, reason: input.reason, lines: input.lines,
    correction: { correctionCase: input.correctionCase, eventDate: input.eventDate,
      vatStatusUnchanged: input.vatStatusUnchanged, refundOrOffsetDate: input.refundOrOffsetDate,
      accountingPeriodEnd: input.accountingPeriodEnd, vatPeriodEnd: input.vatPeriodEnd,
      retentionExtensionThrough: input.retentionExtensionThrough, legalHold: input.legalHold } }
  assert.equal(FinanceNativeCreditCommitSchema.safeParse(command).success, true)
  for (const invalid of [{ ...command, correction: undefined }, { ...command, authorityApproved: true },
    { ...command, lines: [{ lineId: 'line-1', netAmount: '10.00' }] },
    { ...command, correction: { ...command.correction, recipientEffortDate: '2026-11-09' } }])
    assert.equal(FinanceNativeCreditCommitSchema.safeParse(invalid).success, false)
})

test('full three-decimal non-VAT correction remains exact beyond binary-number integer precision', () => {
  const original = creditOriginalInput()
  original.draft.currency!.value = 'KWD'
  original.draft.lines[0]!.quantity.value = '10000'
  original.draft.lines[0]!.unitPrice.value = '999999999999.999'
  original.draft.lines[0]!.tax.value = { mode: 'none' }
  original.issuer.business.taxRegistrations = []
  original.facts.taxTreatment = 'non_registered_domestic'; original.facts.vatStatus = 'non_registered'
  original.facts.taxPointDate = null; original.facts.ukTaxPointBasis = null; original.facts.vatPeriodEnd = null
  original.calculation = calculateFinanceInvoice({ policyVersion: 'finance-line-half-up-v1', currency: 'KWD',
    lines: [{ lineId: 'line-1', quantity: '10000', unitPrice: '999999999999.999', discountPercent: '0', tax: { mode: 'none' } }] })
  assert.equal(evaluateFinanceNativeIssueRules(original).status, 'accepted')
  assert.equal(original.calculation.grossAmount, '9999999999999990.000')
  const input = creditCorrectionInput(original, original.calculation.netAmount)
  input.lines[0]!.quantity = '10000'
  const calculation = acceptedCredit(input)
  const state = addCreditState(original.calculation, input.priorCredits, calculation)
  assert.equal(state[0]?.netAmount, '9999999999999990.000')
  assertCreditPrefix(original, state)
})
