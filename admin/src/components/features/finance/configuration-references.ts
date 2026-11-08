import type { FinanceCategory, FinanceSession } from './finance-records'
import { financeAccount, financeAccounts } from './ledger-model'
import { resolveFinanceCategoryForNewUse, selectFinanceCategories } from './settings-model'

/** Select values carry identity; labels are always projected from the canonical record. */
export const settingsAccountOptions = (session: FinanceSession) => financeAccounts(session)
  .filter(account => !account.archived).map(account => ({ value: account.id,
    label: settingsAccountLabel(session, account.id) }))
export const settingsAccountLabel = (session: FinanceSession, id: string): string => {
  const account = financeAccount(session, id)
  if (!account) return '—'
  const matches = financeAccounts(session).filter(other => other.name === account.name
    && other.currency === account.currency)
  const ordinal = matches.length > 1 ? ` · #${matches.findIndex(row => row.id === id) + 1}` : ''
  return `${account.name} · ${account.currency}${ordinal}`
}
export const activeSettingsAccount = (session: FinanceSession, id: string) => {
  const account = financeAccount(session, id)
  return account && !account.archived ? account : undefined
}
/** Legacy authored field values are normalized only on input, never used as saved ownership. */
export const settingsAccountId = (session: FinanceSession, value: string): string => {
  if (financeAccount(session, value)) return value
  const matches = financeAccounts(session).filter(account => settingsAccountLabel(session, account.id) === value
    || `${account.name} · ${account.currency}` === value || account.name === value)
  return matches.length === 1 ? matches[0]!.id : value
}
export const financeCategoryOptions = (session: FinanceSession, kind: string) =>
  selectFinanceCategories(session).filter(category => category.kind === kind)
    .map(category => ({ value: category.id, label: category.name }))
export const financeCategoryId = (session: FinanceSession, value: string): string =>
  session.records.categories.find(category => category.id === value)?.id
    ?? session.records.categories.find(category => category.name === value)?.id ?? value
export const newFinanceCategory = (session: FinanceSession, id: string, kind: string): FinanceCategory | undefined => {
  const category = resolveFinanceCategoryForNewUse(session, financeCategoryId(session, id))
  return category?.kind === kind ? category : undefined
}
export const incomeCategoryField = 'finance-income-category'

export const cashCategoryFields: Record<string, string> = { transaction_new: 'select_624',
  transaction_edit: 'select_641', income_new: incomeCategoryField }
export const cashCategoryFieldChange = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined => cashCategoryFields[screen] === id
  ? { ...session, fields: { ...session.fields, [`${screen}:${id}`]: financeCategoryId(session, value) } } : undefined
