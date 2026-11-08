import navigation from './data/navigation.json'
import { FINANCE_MENU } from './mock-routes'
import type { IconName } from '../../primitives/icons'

export const FINANCE_MENU_ICONS: Record<(typeof FINANCE_MENU)[number], IconName> = {
  overview: 'dashboard', receipts: 'fileText', transactions: 'rows', accounts: 'credits',
  invoices: 'fileSpreadsheet', suppliers: 'organisation', schedules: 'calendarClock',
  reports: 'barChart', preferences: 'settings',
}
const owners: Record<string, string> = { old_cash_account: 'accounts', main_account_restore: 'accounts',
  retail_account: 'accounts', retail_account_new: 'accounts', retail_accounts: 'accounts',
  retail_capture: 'receipts', retail_receipt_review: 'receipts', retail_receipt_ready: 'receipts', retail_receipts: 'receipts',
  retail_transactions: 'transactions', retail_invoices: 'invoices', retail_suppliers: 'suppliers',
  retail_schedules: 'schedules', retail_reports: 'reports', retail_preferences: 'preferences', retail_setup: 'preferences' }
export const financeMenuOwner = (screen: string): string | undefined =>
  owners[screen] ?? (navigation.active as Record<string, string | null>)[screen] ?? undefined
const entityIcons: Record<string, IconName> = {
  categories: 'pricing', category_archive: 'pricing', category_edit: 'pricing', category_income: 'pricing',
  category_income_archive: 'pricing', category_new: 'pricing', category_travel: 'pricing', category_travel_archive: 'pricing',
  tags: 'pricing', tags_saved: 'pricing', tags_travel_saved: 'pricing',
  exchange_rates: 'credits', exchange_rate_edit: 'credits', connections: 'connections', connection_xero: 'connections',
  connection_checked: 'connections', connection_reconnect: 'connections', connection_return: 'connections',
  intake: 'inbox', intake_copied: 'inbox', intake_rule: 'inbox', intake_rule_saved: 'inbox',
  templates: 'book', template_edit: 'book', template_income: 'book', template_transfer: 'book',
  transaction_calendar: 'calendar', transactions_calendar_day: 'calendar',
  evidence_view_edit: 'fileText', evidence_view_edit_2: 'fileText', evidence_view_new: 'fileText', evidence_view_new_2: 'fileText',
  evidence_view_edit_download: 'fileText', evidence_view_edit_2_download: 'fileText',
  evidence_view_new_download: 'fileText', evidence_view_new_2_download: 'fileText',
  supplier_bill: 'fileText', supplier_bill_paid: 'fileText', supplier_bill_source: 'fileText',
  supplier_pay: 'rows', supplier_pay_confirm: 'rows', supplier_pay_new: 'rows',
  supplier_payment: 'rows', supplier_pay_new_confirm: 'rows',
  credit_note: 'fileText', credit_note_source: 'fileText', credit_note_download: 'fileText',
  upload: 'cloudUpload', upload_partial: 'cloudUpload', upload_progress: 'cloudUpload',
  clients: 'contacts', clients_customer: 'contacts', clients_finance_off: 'contacts', retail_clients: 'contacts',
  retail_account: 'credits', retail_account_new: 'credits', retail_accounts: 'credits',
  retail_capture: 'fileText', retail_receipt_review: 'fileText', retail_receipt_ready: 'fileText', retail_receipts: 'fileText',
  retail_transactions: 'rows', retail_invoices: 'fileSpreadsheet', retail_suppliers: 'organisation',
  retail_schedules: 'calendarClock', retail_reports: 'barChart', retail_preferences: 'settings', retail_setup: 'settings',
  team_other: 'team', team_switch: 'team', readonly_teams: 'team', permitted_teams: 'team', retail_switch: 'team',
  access_lost: 'lock', finance_off: 'lock', rollout_review: 'settings',
  invoice_pdf_ready: 'fileSpreadsheet', invoice_pdf_request: 'fileSpreadsheet',
  invoice_issued_pdf_ready: 'fileSpreadsheet', invoice_issued_pdf_request: 'fileSpreadsheet',
  invoice_delivery_failed: 'fileSpreadsheet', invoice_delivery_uncertain: 'fileSpreadsheet',
  invoice_mailbox_reconnect: 'fileSpreadsheet', reminder_failed: 'fileSpreadsheet',
  reminder_mailbox_reconnect: 'fileSpreadsheet', reminder_uncertain: 'fileSpreadsheet',
  xero_delivery_failed: 'fileText', xero_delivery_uncertain: 'fileText', xero_draft_reconnect: 'fileText',
}
export const financePageIcon = (screen: string, authoredIcon?: string): IconName =>
  entityIcons[screen] ?? (authoredIcon === 'receipt' ? 'fileText' : undefined)
  ?? (FINANCE_MENU_ICONS as Record<string, IconName>)[financeMenuOwner(screen) ?? ''] ?? 'credits'
