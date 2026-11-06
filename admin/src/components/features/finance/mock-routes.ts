export const financeScreenId = (route: string): string => {
  return route.startsWith('m_') ? route.slice(2) : route
}
export const financeMockPath = (route: string): string => {
  const id = financeScreenId(route)
  return id === 'overview' ? '/finance' : `/finance/${id}`
}
export const FINANCE_MENU = [
  'overview', 'receipts', 'transactions', 'accounts', 'invoices', 'suppliers', 'schedules', 'reports', 'preferences',
] as const
