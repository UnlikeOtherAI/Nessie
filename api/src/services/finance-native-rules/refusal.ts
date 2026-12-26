import {
  FINANCE_NATIVE_ALL_ISSUER_RULESETS, financeNativeRulesWindow,
  type FinanceNativeCorrectionRuleInput, type FinanceNativeIssueRuleInput,
  type FinanceNativeRuleFailure, type FinanceNativeRulesRefusal,
} from '@nessie/schemas/finance-native-rules'
import { creditDateInRules, inRulesWindow } from './common.js'

type Ruleset = FinanceNativeIssueRuleInput['issuer']['ruleset']
export const financeNativeRulesRefusal = (reason: FinanceNativeRulesRefusal['reason'],
  ruleset: Ruleset): FinanceNativeRulesRefusal | null => {
  const window = financeNativeRulesWindow(ruleset?.version)
  return window && { reason, ...window }
}
const has = (failures: readonly FinanceNativeRuleFailure[], code: FinanceNativeRuleFailure['code']) =>
  failures.some(failure => failure.code === code)

/** Names the step a person can take. Null when the refusal has nothing to do with dates or e-invoicing. */
export const financeNativeInvoiceRefusal = (input: FinanceNativeIssueRuleInput,
  failures: readonly FinanceNativeRuleFailure[]): FinanceNativeRulesRefusal | null => {
  const { issuer, draft, facts } = input
  if (has(failures, 'date_outside_rules_version')) {
    const dates = [facts.supplyDate, ...(draft.issueDate ? [draft.issueDate.value] : [])]
    const later = FINANCE_NATIVE_ALL_ISSUER_RULESETS.some(rule => rule.issuingCountryCode === issuer.issuingCountryCode
      && rule.reference.version !== issuer.ruleset?.version
      && dates.every(date => inRulesWindow(rule.reference.version, date)))
    return financeNativeRulesRefusal(later ? 'later_rules' : 'outside_rules', issuer.ruleset)
  }
  return has(failures, 'e_invoicing_clearance_required')
    ? financeNativeRulesRefusal('e_invoicing_required', issuer.ruleset) : null
}

/** A credit note keeps the rules its original invoice was issued under, whatever the issuer uses now. */
export const financeNativeCreditDateRefusal = (original: Ruleset, issueDate: string):
FinanceNativeRulesRefusal | null => {
  const window = financeNativeRulesWindow(original?.version)
  if (!original || !window || creditDateInRules(original.version, issueDate)) return null
  return { reason: issueDate > window.effectiveThrough ? 'credit_rules_ended' : 'outside_rules', ...window }
}
export const financeNativeCreditRefusal = (input: FinanceNativeCorrectionRuleInput,
  failures: readonly FinanceNativeRuleFailure[]): FinanceNativeRulesRefusal | null => {
  const ruleset = input.original.issuer.ruleset
  if (has(failures, 'date_outside_rules_version')) {
    return financeNativeCreditDateRefusal(ruleset, input.issueDate) ?? financeNativeRulesRefusal('outside_rules', ruleset)
  }
  return has(failures, 'e_invoicing_clearance_required')
    ? financeNativeRulesRefusal('e_invoicing_required', ruleset) : null
}
