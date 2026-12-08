/**
 * The shape of Finance's written help. A key is `namespace:path`. Words naming
 * a control are the control's own translation key, so the help quotes exactly
 * what the screen shows in every language.
 */
export type FinanceHelpKey = `${string}:${string}`
export type FinanceHelpEntry = {
  term: FinanceHelpKey
  text: FinanceHelpKey
  /** Other controls the sentence names, as interpolation values. */
  labels: Readonly<Record<string, FinanceHelpKey>>
}
export type FinanceHelpGroup = { id: string; title: FinanceHelpKey; entries: readonly FinanceHelpEntry[] }
export type FinanceHelpPageContent = {
  title: FinanceHelpKey
  summary: FinanceHelpKey
  groups: readonly FinanceHelpGroup[]
}

/** The namespaces the help reads; the screen loads them with its translator. */
export const FINANCE_HELP_NAMESPACES = [
  'financeHelp', 'finance', 'financeNativeSummary', 'financeNativeDocuments', 'financeNativeSettlements',
  'financeNativeIssuer', 'financeNativeActions', 'financeNativeDelivery',
  'channels', 'emailTriggerReplies', 'common', 'financePayroll', 'payrollTime', 'payrollImport',
] as const

export const own = (path: string): FinanceHelpKey => `financeHelp:${path}`
export const fin = (path: string): FinanceHelpKey => `finance:${path}`
export const summaryKey = (path: string): FinanceHelpKey => `financeNativeSummary:${path}`
export const documents = (path: string): FinanceHelpKey => `financeNativeDocuments:${path}`
export const settlements = (path: string): FinanceHelpKey => `financeNativeSettlements:${path}`
export const issuer = (path: string): FinanceHelpKey => `financeNativeIssuer:${path}`
export const actions = (path: string): FinanceHelpKey => `financeNativeActions:${path}`
export const delivery = (path: string): FinanceHelpKey => `financeNativeDelivery:${path}`

/** `term` names a control or a topic; `text` is a `financeHelp` sentence about it. */
export const entry = (
  term: FinanceHelpKey, text: string, labels: Readonly<Record<string, FinanceHelpKey>> = {},
): FinanceHelpEntry => ({ term, text: own(text), labels })

export const group = (id: string, entries: readonly FinanceHelpEntry[]): FinanceHelpGroup =>
  ({ id, title: own('sections.' + id), entries })

export const openRow = (text: string, labels?: Readonly<Record<string, FinanceHelpKey>>) =>
  entry(own('terms.openRow'), text, labels)
export const searchEntry = entry(fin('cash.search'), 'common.search')
