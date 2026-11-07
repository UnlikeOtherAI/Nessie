import navigation from './data/navigation.json'
import { FINANCE_MENU } from './mock-routes'
import type { IconName } from '../../primitives/icons'

export const FINANCE_MENU_ICONS: Record<(typeof FINANCE_MENU)[number], IconName> = {
  overview: 'dashboard', receipts: 'fileText', transactions: 'rows', accounts: 'credits',
  invoices: 'fileSpreadsheet', suppliers: 'organisation', schedules: 'calendarClock',
  reports: 'barChart', preferences: 'settings',
}
const owners: Record<string, string> = { old_cash_account: 'accounts', main_account_restore: 'accounts' }
export const financeMenuOwner = (screen: string): string | undefined =>
  owners[screen] ?? (navigation.active as Record<string, string | null>)[screen] ?? undefined
export const financePageIcon = (screen: string): IconName =>
  (FINANCE_MENU_ICONS as Record<string, IconName>)[financeMenuOwner(screen) ?? ''] ?? 'credits'
