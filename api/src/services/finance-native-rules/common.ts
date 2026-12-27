import { createHash } from 'node:crypto'
import type { z } from 'zod'
import { financeNativeRulesWindow, FINANCE_NATIVE_RULES_VERSION,
  type FinanceNativeRuleFailure, type FinanceNativeIssueRuleResult } from '@nessie/schemas/finance-native-rules'

export type Fail = (path: (string | number)[], code: FinanceNativeRuleFailure['code']) => void
export const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
export const day = (value: string): number => new Date(value + 'T00:00:00.000Z').getTime() / 86400000
export const addYears = (value: string, years: number): string => {
  const date = new Date(value + 'T00:00:00.000Z')
  const month = date.getUTCMonth()
  date.setUTCFullYear(date.getUTCFullYear() + years)
  if (date.getUTCMonth() !== month) date.setUTCDate(0)
  return date.toISOString().slice(0, 10)
}
export const inRulesWindow = (version: string, value: string): boolean => {
  const window = financeNativeRulesWindow(version)
  return window !== null && value >= window.effectiveFrom && value <= window.effectiveThrough
}
/** Version 1 bounds a credit note by its own window. Version 2 sets only the first date. */
export const creditDateInRules = (version: string, value: string): boolean => {
  const window = financeNativeRulesWindow(version)
  return window !== null && value >= window.effectiveFrom
    && (version !== FINANCE_NATIVE_RULES_VERSION || value <= window.effectiveThrough)
}
export const refused = (failures: FinanceNativeRuleFailure[]): Extract<FinanceNativeIssueRuleResult,
  { status: 'refused' }> => ({ status: 'refused', failures, draftPreserved: true, issueReadiness: 'unavailable' })
export const invalid = (error: z.ZodError): ReturnType<typeof refused> => refused(error.issues.map(issue =>
  ({ path: issue.path, code: 'invalid_input' })))

/** Input has already been parsed into the strict, ordered contract. No commercial values are logged. */
export const commitment = (input: unknown): string => createHash('sha256').update(JSON.stringify(input)).digest('hex')
