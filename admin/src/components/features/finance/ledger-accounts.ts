import { financeField, type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'
import { financeAccount, financeMovement, accountBalanceMinor, ledgerAmount, ledgerDate, ledgerMinor,
  ledgerDraftId, finishLedgerDraft, ledgerFailure, updateLedger, commitLedgerMovement, clearLedgerFields,
  type LedgerAccount } from './ledger-model'
import { settingsAccountId } from './configuration-references'
import { withFinanceSettings } from './settings-model'

export const accountScheduleUses = (session: FinanceSession, accountId: string) =>
  Object.values(session.records.settings.schedules).filter(row => row.accountId === accountId)
export const archiveReplacement = (session: FinanceSession) => financeAccount(session, settingsAccountId(session,
  financeField(session, 'account_archive_replace', 'select_2306', 'reserve')))

export const selectedLedgerAccount = (session: FinanceSession) =>
  financeAccount(session, session.records.ledger.selectedAccountId) ?? financeAccount(session, 'main')!
export const ledgerAccountFields = (screen: string, session: FinanceSession): Record<string, string> => {
  const account = selectedLedgerAccount(session)
  if (screen === 'balance_adjust') return { input_823: account.id === 'main' ? '12340.67'
    : ledgerAmount(accountBalanceMinor(session, account.id), account.currency), input_824: 'Opening cash discrepancy' }
  if (screen === 'account_edit') return { input_800: account.name, select_801: account.parentId ? 'Business accounts' : 'None' }
  if (screen === 'account_card_edit') {
    const card = financeAccount(session, 'card')!
    return { input_2908: card.name, input_2909: card.creditLimit ?? '0.00' }
  }
  return {}
}
export const ledgerAccountRoute = (id: string): string => ({ main: 'account', card: 'account_card', eur: 'account_eur',
  reserve: 'account_reserve', 'old-cash': 'old_cash_account', 'old-eur': 'account_old_eur' }[id] ?? 'account')

export const reduceLedgerAccounts = (command: FinanceCommand, result: FinanceTransition): FinanceTransition => {
  let { session, destination } = result
  const { screen, nodeId } = command
  const ledger = session.records.ledger
  const get = (id: string, fallback = '') => financeField(session, screen, id,
    ledgerAccountFields(screen, session)[id] ?? fallback)
  const saveAccount = (account: LedgerAccount) => { session = updateLedger(session,
    { accounts: { ...session.records.ledger.accounts, [account.id]: account },
      selectedAccountId: account.id, error: undefined }) }
  if (['account_new', 'child_account_new'].includes(screen) && ['button_735', 'button_3364'].includes(nodeId ?? '')) {
    const child = screen === 'child_account_new'
    const name = get(child ? 'input_3360' : 'input_727', child ? 'Studio cash' : 'Main account').trim()
    const currency = get(child ? 'select_3362' : 'select_730', 'GBP')
    const opening = get(child ? 'input_3363' : 'input_731', '0.00')
    const date = child ? '2026-11-01' : get('input_732', '2026-11-01')
    if (!name) return ledgerFailure(session, screen, 'required')
    if (!['GBP', 'EUR', 'USD', 'CZK', 'KWD'].includes(currency)
      || ledgerMinor(opening, currency) === undefined) return ledgerFailure(session, screen, 'amount')
    if (!ledgerDate(date)) return ledgerFailure(session, screen, 'date')
    const id = ledgerDraftId(session, screen)
    if (!ledger.submissions[screen]) saveAccount({ id, name, currency, opening, date, archived: false,
      type: child ? 'Cash' : get('select_728', 'Cash'),
      parentId: child || get('select_729', 'None') === 'Business accounts' ? 'business' : undefined })
    if (child) session = updateLedger(session, { childAccountId: id })
    session = finishLedgerDraft(updateLedger(session, { selectedAccountId: id }), screen, id)
    destination = child ? 'child_account' : 'account'
  }
  if (screen === 'account_edit' && nodeId === 'button_803') {
    const name = get('input_800').trim()
    if (!name) return ledgerFailure(session, screen, 'required')
    saveAccount({ ...selectedLedgerAccount(session), name,
      parentId: get('select_801') === 'None' ? undefined : 'business' })
  }
  if (screen === 'account_card_edit' && nodeId === 'button_2911') {
    const name = get('input_2908').trim(), creditLimit = get('input_2909')
    if (!name) return ledgerFailure(session, screen, 'required')
    if (ledgerMinor(creditLimit) === undefined || ledgerMinor(creditLimit)! < 0) return ledgerFailure(session, screen, 'amount')
    saveAccount({ ...financeAccount(session, 'card')!, name, creditLimit })
  }
  if (screen === 'balance_adjust' && nodeId === 'button_826') {
    const account = selectedLedgerAccount(session), amount = get('input_823', '12340.67'), reason = get('input_824', 'Opening cash discrepancy').trim()
    if (account.archived) return ledgerFailure(session, screen, 'account')
    const minor = ledgerMinor(amount, account.currency)
    if (minor === undefined) return ledgerFailure(session, screen, 'amount')
    if (!reason) return ledgerFailure(session, screen, 'required')
    const date = get('ledger-adjustment-date', '2026-11-04')
    if (!ledgerDate(date)) return ledgerFailure(session, screen, 'date')
    const id = ledgerDraftId(session, screen)
    if (!financeMovement(session, id, true)) session = commitLedgerMovement(session,
    { id, payee: reason, reference: '',
      date, accountId: account.id, account: account.name, currency: account.currency,
      amount: ledgerAmount(minor - accountBalanceMinor(session, account.id, date), account.currency),
      category: 'Balance adjustment', kind: 'adjustment', note: reason, history: [`Balance corrected to ${amount}: ${reason}`] })
    session = finishLedgerDraft(session, screen, id)
  }
  if (nodeId === 'button_2310' && screen === 'account_archive_confirm') {
    const account = selectedLedgerAccount(session)
    const schedules = accountScheduleUses(session, account.id), replacement = archiveReplacement(session)
    if (schedules.length && (!replacement || replacement.archived || replacement.id === account.id
      || replacement.currency !== account.currency)) {
      return ledgerFailure(session, screen, 'account')
    }
    if (schedules.length) session = withFinanceSettings(session, {
      schedules: { ...session.records.settings.schedules, ...Object.fromEntries(schedules.map(row => [row.id,
        { ...row, accountId: replacement!.id }])) },
    })
    saveAccount({ ...account, archived: true, archiveScheduleIds: schedules.map(row => row.id) })
  }
  if (['button_819', 'button_4053'].includes(nodeId ?? '') || screen === 'main_account_restore'
    && command.actions.some(action => action.stateKey === 'main_archived' && action.value === false)) {
    const account = screen === 'account_restore' ? financeAccount(session, 'old-cash')! : selectedLedgerAccount(session)
    saveAccount({ ...account, archived: false })
  }
  const leavingEditor = ['account_edit', 'account_card_edit', 'account_new', 'child_account_new', 'balance_adjust'].includes(screen)
    && destination && destination !== screen
  if (leavingEditor && destination && !['account_archive', 'balance_adjust'].includes(destination)) {
    session = clearLedgerFields(session, screen)
  }
  return { session, destination }
}
