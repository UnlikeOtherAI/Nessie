export const financeSettingsRoot = '/admin/finance'
export const financeSettingsTabs = ['entities', 'banks', 'reporting', 'labels', 'issuer', 'ledger', 'access', 'employers', 'payroll'] as const
export type FinanceSettingsTab = typeof financeSettingsTabs[number]
export function financeSettingsPath(tab: FinanceSettingsTab, search = '') {
  const query = new URLSearchParams(search)
  if (tab !== 'banks') query.set('section', tab)
  else query.delete('section')
  return financeSettingsRoot + (query.size ? '?' + query : '')
}

export function financeSettingsPayrollOrigin(state: unknown): string | null {
  const path = state && typeof state === 'object' && 'financeSettingsPayrollOrigin' in state
    ? state.financeSettingsPayrollOrigin : null
  return typeof path === 'string' && /^\/finance\/live\/payroll(?:\/[\w-]+)*(?:[?#].*)?$/.test(path) ? path : null
}
