export const financeSettingsRoot = '/admin/finance'
export const financeSettingsTabs = ['banks', 'reporting', 'labels', 'issuer', 'ledger', 'access', 'employers', 'payroll'] as const
export type FinanceSettingsTab = typeof financeSettingsTabs[number]
export function financeSettingsPath(tab: FinanceSettingsTab, search = '') {
  const query = new URLSearchParams(search)
  if (tab !== 'banks') query.set('section', tab)
  else query.delete('section')
  return financeSettingsRoot + (query.size ? '?' + query : '')
}
