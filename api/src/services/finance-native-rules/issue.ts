import { isDeepStrictEqual } from 'node:util'
import {
  FINANCE_NATIVE_MONEY_POLICY_VERSION, FINANCE_NATIVE_CURRENCY_CATALOGUE_VERSION,
  FINANCE_NATIVE_ISSUER_RULESETS, FINANCE_NATIVE_RULES_VERSION, FINANCE_NATIVE_RULES_EFFECTIVE_FROM,
  FINANCE_NATIVE_RULES_EFFECTIVE_THROUGH, FINANCE_NATIVE_RULE_SOURCE_DATE,
  FinanceNativeIssueRuleInputSchema, FinanceNativeIssueRuleResultSchema,
  type FinanceNativeIssueRuleResult, type FinanceNativeIssueRuleInput, type FinanceNativeRuleFailure,
} from '@nessie/schemas/finance-native-rules'
import { calculateFinanceInvoice } from '../finance-money/invoice.js'
import { decimalUnits, getFinanceCurrencyPrecision, minorAmount, roundHalfUp } from '../finance-money/exact.js'
import { addYears, commitment, invalid, refused, same, type Fail } from './common.js'
import {
  FINANCE_NATIVE_RULES_V2_VERSION,
  getFinanceInvoicingJurisdiction,
} from '@nessie/schemas/finance-invoicing-jurisdictions'
import { evaluateFinanceNativeEuUkV2IssueRules } from './eu-uk-issue.js'
import { validateParticulars } from './particulars.js'

function validateTaxAndAmounts(input: FinanceNativeIssueRuleInput, country: 'GB' | 'CZ', fail: Fail): void {
  const { issuer, draft, facts, calculation } = input
  if (calculation.currencyCatalogueVersion !== FINANCE_NATIVE_CURRENCY_CATALOGUE_VERSION)
    fail(['calculation', 'currencyCatalogueVersion'], 'calculation_mismatch')
  const vat = facts.taxTreatment === 'domestic_standard'
  if ((!vat && facts.taxTreatment !== 'non_registered_domestic'))
    fail(['facts', 'taxTreatment'], 'tax_treatment_unsupported')
  if (facts.vatStatus !== (vat ? 'registered' : 'non_registered'))
    fail(['facts', 'vatStatus'], 'vat_status_unsupported')
  const scheme = country === 'GB' ? 'GB_VAT' : 'CZ_DIC'
  const registrations = issuer.business.taxRegistrations.filter(item => item.scheme === scheme)
  // A Czech DIČ can exist without VAT registration. Explicit dated status decides treatment.
  if ((vat && registrations.length !== 1) || registrations.length > 1 || (registrations.length === 1
    && !(country === 'GB' ? /^GB[0-9]{9}$/ : /^CZ[0-9]{8,10}$/).test(registrations[0]?.value ?? '')))
    fail(['issuer', 'business', 'taxRegistrations'], 'registration_invalid')
  if (!draft.currency) { fail(['draft', 'currency'], 'calculation_invalid'); return }
  const currency = draft.currency.value
  if (vat && currency !== (country === 'GB' ? 'GBP' : 'CZK')) {
    fail(['facts', 'localTaxFx'], 'vat_fx_policy_unsupported')
    if (!facts.localTaxFx) fail(['facts', 'localTaxFx'], 'local_tax_fx_missing')
  } else if (facts.localTaxFx) fail(['facts', 'localTaxFx'], 'unexpected_tax_fx')
  if (!['none', 'unconditional_before_tax'].includes(facts.discountTreatment))
    fail(['facts', 'discountTreatment'], 'scenario_unsupported')
  const rate = country === 'GB' ? '20' : '21'
  for (const [index, line] of draft.lines.entries()) {
    if (!line.description.value.trim()) fail(['draft', 'lines', index, 'description'], 'line_particulars_incomplete')
    if (facts.discountTreatment === 'none' && decimalUnits(line.discountPercent.value, 6) !== 0n)
      fail(['draft', 'lines', index, 'discountPercent'], 'scenario_unsupported')
    const tax = line.tax.value
    if (vat ? tax.mode !== 'exclusive' || tax.components.length !== 1
      || tax.components[0]?.componentId !== 'vat' || decimalUnits(tax.components[0]?.ratePercent ?? '0', 6)
        !== decimalUnits(rate, 6) : tax.mode !== 'none')
      fail(['draft', 'lines', index, 'tax'], 'tax_shape_mismatch')
    if (country === 'CZ' && vat) {
      // Do not round an intermediate tax base before applying §37. Enter the accepted cent base explicitly.
      const extension = decimalUnits(line.quantity.value, 6) * decimalUnits(line.unitPrice.value, 8)
      const discounted = extension * (100000000n - decimalUnits(line.discountPercent.value, 6))
      const denominator = 10n ** 22n
      if ((discounted * 100n) % denominator !== 0n)
        fail(['draft', 'lines', index, 'unitPrice'], 'tax_base_rounding_unsupported')
    }
  }
  try {
    const expected = calculateFinanceInvoice({ policyVersion: FINANCE_NATIVE_MONEY_POLICY_VERSION, currency,
      lines: draft.lines.map(line => ({ lineId: line.lineId, quantity: line.quantity.value,
        unitPrice: line.unitPrice.value, discountPercent: line.discountPercent.value, tax: line.tax.value })) })
    if (!isDeepStrictEqual(expected, calculation)) fail(['calculation'], 'calculation_mismatch')
    if (country === 'CZ' && vat && roundHalfUp(minorAmount(currency, expected.netAmount) * 21n, 100n)
      !== minorAmount(currency, expected.taxAmount)) fail(['calculation', 'taxAmount'], 'tax_group_rounding_unsupported')
    if (getFinanceCurrencyPrecision(currency) !== calculation.precision) fail(['calculation', 'precision'], 'calculation_mismatch')
    if (minorAmount(currency, expected.grossAmount) === 0n) fail(['calculation', 'grossAmount'], 'calculation_invalid')
  } catch { fail(['calculation'], 'calculation_invalid') }
}

/** Pure preflight. The canonical writer must independently admit current authority and real effect services. */
export function evaluateFinanceNativeIssueRules(input: unknown): FinanceNativeIssueRuleResult {
  const parsed = FinanceNativeIssueRuleInputSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const value = parsed.data
  const { issuer, facts, draft, calculation } = value
  const failures: FinanceNativeRuleFailure[] = []
  const fail: Fail = (path, code) => { failures.push({ path, code }) }
  const country = issuer.issuingCountryCode
  if (issuer.ruleset?.version === FINANCE_NATIVE_RULES_V2_VERSION) {
    const spec = country ? getFinanceInvoicingJurisdiction(country) : null
    if (!spec) {
      return refused([{ path: ['issuer', 'issuingCountryCode'], code: 'issuer_country_unsupported' }])
    }
    return evaluateFinanceNativeEuUkV2IssueRules(value, spec)
  }
  if (country !== 'GB' && country !== 'CZ') return refused([{ path: ['issuer', 'issuingCountryCode'],
    code: 'issuer_country_unsupported' }])
  const ruleset = FINANCE_NATIVE_ISSUER_RULESETS.find(rule => rule.issuingCountryCode === country)
  if (!ruleset) throw new Error('Missing native country policy')
  if (draft.currency && !ruleset.supportedCurrencyCodes.includes(draft.currency.value))
    fail(['draft', 'currency'], 'scenario_unsupported')
  if (!same(issuer.ruleset, ruleset.reference)) fail(['issuer', 'ruleset'], 'ruleset_mismatch')
  if (!same(issuer.retentionPolicy, ruleset.retentionPolicy)) fail(['issuer', 'retentionPolicy'], 'retention_policy_mismatch')
  validateParticulars(value, country, fail)
  validateTaxAndAmounts(value, country, fail)
  if (failures.length) return refused(failures)
  if (!draft.issueDate || !draft.dueDate) throw new Error('Validated native dates missing')
  const vat = facts.taxTreatment === 'domestic_standard'
  const retentionFloors = [addYears(facts.accountingPeriodEnd, country === 'GB' ? 6 : 5)]
  if (vat && facts.vatPeriodEnd) retentionFloors.push(addYears(facts.vatPeriodEnd, country === 'GB' ? 6 : 10))
  if (facts.retentionExtensionThrough) retentionFloors.push(facts.retentionExtensionThrough)
  return FinanceNativeIssueRuleResultSchema.parse({ status: 'accepted', evidence: {
    inputHash: commitment(value), inputHashVersion: 'native-rules-input-v1',
    rulesVersion: FINANCE_NATIVE_RULES_VERSION, country,
    effectiveFrom: FINANCE_NATIVE_RULES_EFFECTIVE_FROM, effectiveThrough: FINANCE_NATIVE_RULES_EFFECTIVE_THROUGH,
    ruleset, issuerReference: issuer.reference, context: value.context,
    supplyDate: facts.supplyDate, issueDate: draft.issueDate.value, taxPointDate: facts.taxPointDate,
    dueDate: draft.dueDate.value, taxTreatment: facts.taxTreatment,
    standardRatePercent: vat ? (country === 'GB' ? '20' : '21') : null, calculation,
    localVat: vat ? { currency: country === 'GB' ? 'GBP' : 'CZK', netAmount: calculation.netAmount,
      taxAmount: calculation.taxAmount } : null,
    minimumRetainThrough: retentionFloors.sort().at(-1), legalHold: facts.legalHold,
    sourceIds: country === 'GB' ? ['UK-1', 'UK-2', 'UK-3', 'UK-4', 'UK-6', 'UK-7', 'UK-8', 'UK-9', 'UK-13']
      : ['CZ-1', 'CZ-2', 'CZ-3', 'CZ-4', 'CZ-7'],
    sourceAccessDate: FINANCE_NATIVE_RULE_SOURCE_DATE,
    roundingInterpretation: 'bounded_product_policy_not_universal_statutory_method',
    effectAdmission: 'requires_current_service_admission', issueReadiness: 'unavailable',
    blockers: ['actual_correction_service_required', 'ledger_authority_retention_admission_required'],
    legalIssueEventRequired: 'customer_availability_or_transmission',
  } })
}
