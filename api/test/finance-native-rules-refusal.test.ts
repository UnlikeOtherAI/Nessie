import assert from 'node:assert/strict'
import test from 'node:test'
import { FINANCE_NATIVE_EU_UK_ISSUER_RULESETS } from '@nessie/schemas/finance-invoicing-jurisdictions'
import { FinanceNativeRulesRefusalSchema, type FinanceNativeIssueRuleInput } from '@nessie/schemas/finance-native-rules'
import { creditCorrectionInput, creditOriginalInput } from './finance-native-credit.fixture.js'
import { evaluateFinanceNativeCorrectionRules, evaluateFinanceNativeIssueRules, financeNativeCreditDateRefusal,
  financeNativeCreditRefusal, financeNativeInvoiceRefusal } from '../src/services/finance-native-rules/index.js'
import { FinanceNativeRulesError } from '../src/services/finance-native-core/index.js'
import { financeNativeFailure } from '../src/services/finance-native-transport/failure.js'
import { financeRefusal } from '../src/mcp/tools/finance-access.js'

const older = { effectiveFrom: '2026-01-01', effectiveThrough: '2026-12-31' }
const newer = { effectiveFrom: '2026-01-01', effectiveThrough: '2027-12-31' }
const datesFailure = [{ code: 'date_outside_rules_version' as const, path: ['draft', 'issueDate'] }]
const dated = (country: 'GB' | 'CZ', day: string): FinanceNativeIssueRuleInput => {
  const input = creditOriginalInput('100', country)
  assert.ok(input.draft.issueDate)
  return { ...input, draft: { ...input.draft, issueDate: { ...input.draft.issueDate, value: day } },
    facts: { ...input.facts, supplyDate: day, taxPointDate: day, plannedAvailabilityDate: day } }
}
const onNewerRules = (input: FinanceNativeIssueRuleInput): FinanceNativeIssueRuleInput => {
  const rule = FINANCE_NATIVE_EU_UK_ISSUER_RULESETS.find(row =>
    row.issuingCountryCode === input.issuer.issuingCountryCode)
  assert.ok(rule)
  return { ...input, issuer: { ...input.issuer, ruleset: rule.reference } }
}

for (const country of ['GB', 'CZ'] as const)
  test(country + ' invoice dated January 2027 on the older rules names the newer rule set', () => {
    const input = dated(country, '2027-01-01')
    const result = evaluateFinanceNativeIssueRules(input)
    assert.ok(result.status === 'refused')
    assert.ok(result.failures.some(failure => failure.code === 'date_outside_rules_version'))
    assert.deepEqual(financeNativeInvoiceRefusal(input, result.failures), { reason: 'later_rules', ...older })
  })

test('a date no rule set covers does not send a person to another rule set', () => {
  assert.deepEqual(financeNativeInvoiceRefusal(dated('GB', '2028-01-01'), datesFailure),
    { reason: 'outside_rules', ...older })
  assert.deepEqual(financeNativeInvoiceRefusal(onNewerRules(dated('GB', '2028-01-01')), datesFailure),
    { reason: 'outside_rules', ...newer })
})

test('refusals about anything other than dates or e-invoicing stay unexplained', () => {
  const input = dated('GB', '2026-11-08')
  assert.equal(financeNativeInvoiceRefusal(input, [{ code: 'recipient_incomplete', path: ['draft', 'billTo'] }]), null)
  assert.deepEqual(financeNativeInvoiceRefusal(input, [{ code: 'e_invoicing_clearance_required', path: [] }]),
    { reason: 'e_invoicing_required', ...older })
})

test('a credit note keeps its original invoice’s rules after 2026', () => {
  const original = creditOriginalInput()
  const input = { ...creditCorrectionInput(original, '10.00'), eventDate: '2027-01-04', issueDate: '2027-01-05' }
  const result = evaluateFinanceNativeCorrectionRules(input)
  assert.ok(result.status === 'refused')
  assert.deepEqual(financeNativeCreditRefusal(input, result.failures), { reason: 'credit_rules_ended', ...older })
  assert.equal(financeNativeCreditDateRefusal(original.issuer.ruleset, '2026-12-31'), null)
  assert.equal(financeNativeCreditDateRefusal(onNewerRules(original).issuer.ruleset, '2028-02-01'), null)
})

test('the refusal keeps its code and carries only the reason and dates to HTTP and program callers', () => {
  const refusal = FinanceNativeRulesRefusalSchema.parse({ reason: 'later_rules', ...older })
  const error = new FinanceNativeRulesError(refusal)
  assert.deepEqual(financeNativeFailure(error),
    { status: error.statusCode, code: 'FINANCE_NATIVE_RULES_REFUSED', details: refusal })
  const answer = financeRefusal(error)
  assert.equal(answer?.code, 'FINANCE_NATIVE_RULES_REFUSED')
  assert.deepEqual(answer?.details, refusal)
  assert.match(String(answer?.error), /Tax and rules/)
})
