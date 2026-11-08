import { incomeCategoryField, newFinanceCategory } from './configuration-references'
import { financeField, type FinanceCommand, type FinanceSession,
  type FinanceTransition } from './finance-records'
import { financeAccount, financeAccounts, financeMovement, ledgerAmount, ledgerMinor, ledgerDate,
  updateLedger, commitLedgerMovement, ledgerFailure, ledgerDraftId, finishLedgerDraft, clearLedgerFields } from './ledger-model'
import { ledgerDetailRoute, ledgerMovementForScreen } from './ledger-identity'
import { cashMutationBlocked } from './cash-allocation-policy'
import { currencyCode, getReceipt } from './receipt-model'

export const ledgerAccountOption = (session: FinanceSession, id: string): string => {
  const account = financeAccount(session, id)
  return account ? `${account.name} · ${account.currency}` : ''
}
export const ledgerAccountFromOption = (session: FinanceSession, value: string) =>
  financeAccounts(session).find(item => `${item.name} · ${item.currency}` === value || item.name === value)
export const ledgerTransactionFields = (screen: string, session: FinanceSession): Record<string, string> => {
  if (screen === 'transaction_new') {
    const accounts = financeAccounts(session).filter(item => !item.archived)
    const account = accounts.find(item => item.id === 'main') ?? accounts[0]
    return { select_619: account ? ledgerAccountOption(session, account.id) : '' }
  }
  const movement = ledgerMovementForScreen(session, screen)
  if (!movement) return {}
  if (screen === 'transaction_edit') return { input_638: String(Math.abs(Number(movement.amount))),
    input_639: movement.date, select_641: movement.categoryId ?? movement.category,
    select_642: ledgerAccountOption(session, movement.accountId ?? 'main'), input_643: movement.note ?? '',
    input_644: movement.tags ?? '' }
  if (screen === 'transaction_location') return { input_665: movement.location ?? '' }
  if (['office_split', 'transaction_split'].includes(screen)) {
    const splits = movement.splits ?? [{ amount: movement.id === 'office' ? '100.00'
      : movement.id === 'harbour' ? '20.00' : String(Math.abs(Number(movement.amount))), category: movement.category },
    { amount: movement.id === 'office' ? '20.00' : movement.id === 'harbour' ? '4.60' : '0.00', category: movement.category }]
    return { input_654: splits[0]!.amount, select_655: splits[0]!.category,
      input_657: splits[1]!.amount, select_658: splits[1]!.category }
  }
  return {}
}
const field = (session: FinanceSession, screen: string, id: string, fallback = ''): string =>
  financeField(session, screen, id, ledgerTransactionFields(screen, session)[id] ?? fallback)
const activeAccount = (session: FinanceSession, option: string) => {
  const account = ledgerAccountFromOption(session, option)
  return account && !account.archived ? account : undefined
}
const positive = (value: string, currency: string): number | undefined => {
  const amount = ledgerMinor(value, currency)
  return amount !== undefined && amount > 0 ? amount : undefined
}
export const movementLocked = (session: FinanceSession, id: string): boolean =>
  Boolean(financeMovement(session, id)?.locked)
  || Object.values(session.records.ledger.statements).some(statement => statement.status === 'complete'
    && statement.snapshot.some(item => item.id === id))

export const reduceLedgerTransactions = (command: FinanceCommand, result: FinanceTransition): FinanceTransition => {
  let { session, destination } = result
  const { screen, nodeId } = command
  const ledger = session.records.ledger
  let movement = ledgerMovementForScreen(session, screen)
  if (screen === 'transaction_new' && nodeId === 'button_636') {
    const account = activeAccount(session, field(session, screen, 'select_619', ledgerAccountOption(session, 'main')))
    if (!account) return ledgerFailure(session, screen, 'account')
    const amount = positive(field(session, screen, 'input_621', '120.00'), account.currency)
    if (amount === undefined) return ledgerFailure(session, screen, 'amount')
    const income = ['Income', 'Refund'].includes(field(session, screen, 'select_617', 'Expense'))
    session = updateLedger(session, { splitDraft: { id: ledgerDraftId(session, screen),
      payee: field(session, screen, 'input_618', 'OfficeLab'), date: field(session, screen, 'input_622', '2026-11-02'),
      accountId: account.id, account: account.name, currency: account.currency,
      amount: ledgerAmount(income ? amount : -amount, account.currency), reference: '',
      category: field(session, screen, 'select_624', 'Office supplies') } })
  }
  if (screen === 'transaction_new' && nodeId === 'button_634') {
    if (ledger.cancelledDraftIds.includes(ledgerDraftId(session, screen))) return ledgerFailure(session, screen, 'review')
    const type = field(session, screen, 'select_617', 'Expense')
    if (!['Expense', 'Income', 'Refund', 'Transfer', 'Balance adjustment'].includes(type)) {
      return ledgerFailure(session, screen, 'review')
    }
    const account = activeAccount(session, field(session, screen, 'select_619', ledgerAccountOption(session, 'main')))
    if (!account) return ledgerFailure(session, screen, 'account')
    const task = session.records.receipts.movementTask
    const owner = task?.receiptId ? getReceipt(session, task.receiptId) : undefined
    const evidence = task?.evidenceReceiptId ? getReceipt(session, task.evidenceReceiptId) : undefined
    if (task?.receiptId && (!owner || ['Deleted', 'Duplicate'].includes(owner.status))
      || task?.evidenceReceiptId && (!evidence || ['Deleted', 'Duplicate'].includes(evidence.status))) {
      return ledgerFailure(session, screen, 'review')
    }
    if (owner && account.currency !== currencyCode(owner.values.currency)) return ledgerFailure(session, screen, 'account')
    if (evidence && ['Transfer', 'Balance adjustment'].includes(type)) return ledgerFailure(session, screen, 'review')
    if (['Transfer', 'Balance adjustment'].includes(type)) {
      const amount = field(session, screen, 'input_621', '120.00'), date = field(session, screen, 'input_622', '2026-11-02')
      const minor = ledgerMinor(amount, account.currency)
      if (minor === undefined || type === 'Transfer' && minor <= 0) return ledgerFailure(session, screen, 'amount')
      if (!ledgerDate(date)) return ledgerFailure(session, screen, 'date')
      const scope = type === 'Transfer' ? 'transfer_new' : 'balance_adjust'
      const id = `${ledgerDraftId(session, screen)}-${scope}`
      const submissions = { ...ledger.submissions }
      delete submissions[scope]
      session = updateLedger(clearLedgerFields(session, scope), { selectedAccountId: account.id,
        draftIds: { ...ledger.draftIds, [scope]: id }, submissions, error: undefined })
      if (type === 'Transfer') {
        const to = financeAccounts(session).find(item => !item.archived && item.id !== account.id)
        if (!to) return ledgerFailure(session, screen, 'account')
        session = updateLedger(session, { transferReview: { id, fromId: account.id, toId: to.id,
          sent: amount, received: to.currency === account.currency ? amount : '', fee: '0.00', date, movementIds: [] } })
      } else session = { ...session, fields: { ...session.fields, 'balance_adjust:input_823': amount,
        'balance_adjust:input_824': field(session, screen, 'input_626'), 'balance_adjust:ledger-adjustment-date': date } }
      return { session, destination: scope }
    }
    const payee = field(session, screen, 'input_618', 'OfficeLab').trim()
    const date = field(session, screen, 'input_622', '2026-11-02')
    const amount = positive(field(session, screen, 'input_621', '120.00'), account.currency)
    const category = newFinanceCategory(session, field(session, screen, 'select_624',
      type === 'Income' ? 'income' : 'office'), type === 'Income' ? 'Income' : 'Expense')
    if (!payee) return ledgerFailure(session, screen, 'required')
    if (!ledgerDate(date)) return ledgerFailure(session, screen, 'date')
    if (amount === undefined) return ledgerFailure(session, screen, 'amount')
    if (!category) return ledgerFailure(session, screen, 'review')
    const id = ledgerDraftId(session, screen)
    movement = { id, payee, date,
      amount: ledgerAmount(['Income', 'Refund'].includes(type) ? amount : -amount, account.currency),
      accountId: account.id, account: account.name, currency: account.currency,
      category: category.name, categoryId: category.id,
      kind: type === 'Income' ? 'income' : type === 'Refund' ? 'refund' : 'expense',
      reference: field(session, screen, 'input_625', 'OL-1082'),
      note: field(session, screen, 'input_626'), tags: field(session, screen, 'input_627', 'November'),
      history: ['Recorded locally'] }
    if (ledger.splitDraft?.id === id && ledger.splitDraft.splits) {
      if (ledger.splitDraft.amount !== movement.amount || ledger.splitDraft.currency !== movement.currency) {
        return ledgerFailure(session, screen, 'split')
      }
      movement.splits = ledger.splitDraft.splits
    }
    if (!financeMovement(session, id, true)) session = commitLedgerMovement(session, movement)
    session = finishLedgerDraft(updateLedger(session, { selectedMovementId: id, splitDraft: undefined,
      movementOrigin: 'transactions' }), screen, id)
    destination = 'transaction'
  }
  if (['income_new', 'child_transaction_new'].includes(screen)
    && ['button_2208', 'button_3372'].includes(nodeId ?? '')) {
    const income = screen === 'income_new'
    const account = financeAccount(session, income ? field(session, screen, 'finance-income-account', 'main')
      : ledger.childAccountId ?? '')
    if (!account || account.archived) return ledgerFailure(session, screen, 'account')
    const payee = field(session, screen, income ? 'input_2204' : 'input_3369', income ? 'Harbour Studio' : 'Corner Shop').trim()
    const amount = positive(field(session, screen, income ? 'input_2205' : 'input_3370', income ? '300.00' : '8.00'),
      account.currency)
    const date = income ? field(session, screen, 'input_2206', '2026-10-28') : '2026-11-05'
    if (!payee) return ledgerFailure(session, screen, 'required')
    if (amount === undefined) return ledgerFailure(session, screen, 'amount')
    if (!ledgerDate(date)) return ledgerFailure(session, screen, 'date')
    const category = income ? newFinanceCategory(session, field(session, screen, incomeCategoryField, 'income'), 'Income')
      : newFinanceCategory(session, 'office', 'Expense')
    if (!category) return ledgerFailure(session, screen, 'review')
    const id = ledgerDraftId(session, screen)
    if (!financeMovement(session, id, true)) session = commitLedgerMovement(session,
    { id, payee, date, accountId: account.id,
      account: account.name, currency: account.currency,
      amount: ledgerAmount(income ? amount : -amount, account.currency),
      category: category.name, categoryId: category.id, kind: income ? 'income' : 'expense', reference: '',
      history: ['Recorded locally'] })
    session = finishLedgerDraft(updateLedger(session, { selectedMovementId: id }), screen, id)
    destination = income ? 'income_saved' : 'child_transactions'
  }
  if (screen === 'transaction_edit' && nodeId === 'button_645') {
    if (!movement) return ledgerFailure(session, screen, 'review')
    if (movementLocked(session, movement.id)) return { session, destination: 'locked_transaction' }
    const account = activeAccount(session, field(session, screen, 'select_642'))
    if (!account || account.currency !== movement.currency) return ledgerFailure(session, screen, 'account')
    const amount = positive(field(session, screen, 'input_638'), account.currency)
    const date = field(session, screen, 'input_639')
    if (amount === undefined) return ledgerFailure(session, screen, 'amount')
    if (!ledgerDate(date)) return ledgerFailure(session, screen, 'date')
    const categoryValue = field(session, screen, 'select_641')
    const unchangedCategory = categoryValue === (movement.categoryId ?? movement.category)
    const category = newFinanceCategory(session, categoryValue, movement.kind === 'income' ? 'Income' : 'Expense')
    if (!unchangedCategory && !category) return ledgerFailure(session, screen, 'review')
    const next = { ...movement, date,
      amount: ledgerAmount(Number(movement.amount) < 0 ? -amount : amount, account.currency),
      accountId: account.id, account: account.name, category: unchangedCategory ? movement.category : category!.name,
      categoryId: unchangedCategory ? movement.categoryId : category!.id,
      note: field(session, screen, 'input_643'), tags: field(session, screen, 'input_644') }
    if (cashMutationBlocked(session, next)) return ledgerFailure(session, screen, 'allocations')
    if (next.splits && Math.abs(ledgerMinor(next.amount, next.currency)!)
      !== next.splits.reduce((sum, row) => sum + ledgerMinor(row.amount, next.currency)!, 0)) delete next.splits
    if (JSON.stringify(next) !== JSON.stringify(movement)) session = commitLedgerMovement(session,
      { ...next, history: [...movement.history ?? [], `Corrected ${date}: ${next.amount} ${next.currency}`] })
    session = updateLedger(session, { error: undefined })
    destination = ledgerDetailRoute(movement.id)
  }
  if (['office_split', 'transaction_split'].includes(screen) && nodeId === 'button_662') {
    if (!movement) return ledgerFailure(session, screen, 'review')
    if (movementLocked(session, movement.id)) return { session, destination: 'locked_transaction' }
    const splits = [['input_654', 'select_655'], ['input_657', 'select_658']].map(([amount, category]) => ({
      amount: field(session, screen, amount!), category: field(session, screen, category!),
    }))
    const amounts = splits.map(row => ledgerMinor(row.amount, movement!.currency))
    if (amounts.some(amount => amount === undefined || amount < 0)
      || amounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0)
        !== Math.abs(ledgerMinor(movement.amount, movement.currency)!)) {
      return ledgerFailure(session, screen, 'split')
    }
    if (ledger.splitDraft?.id === movement.id) {
      session = updateLedger(session, { splitDraft: { ...movement, splits }, error: undefined })
      return { session: clearLedgerFields(session, screen), destination: 'transaction_new' }
    }
    if (JSON.stringify(splits) !== JSON.stringify(movement.splits)) {
      session = commitLedgerMovement(session, { ...movement, splits })
    }
    session = updateLedger(session, { error: undefined })
    destination = ledgerDetailRoute(movement.id)
  }
  if (screen === 'transaction_location' && ['button_668', 'button_669'].includes(nodeId ?? '')) {
    if (!movement) return ledgerFailure(session, screen, 'review')
    if (movementLocked(session, movement.id)) return { session, destination: 'locked_transaction' }
    session = commitLedgerMovement(session, { ...movement,
      location: nodeId === 'button_669' ? '' : field(session, screen, 'input_665').trim() })
    session = clearLedgerFields(session, screen)
    destination = ledgerDetailRoute(movement.id)
  }
  if (screen === 'transaction_delete' && nodeId === 'button_650') {
    if (!movement) return { session, destination: 'transactions' }
    if (movementLocked(session, movement.id)) return { session, destination: 'locked_transaction' }
    if (cashMutationBlocked(session, { ...movement, deleted: true })) return ledgerFailure(session, screen, 'allocations')
    session = commitLedgerMovement(session, { ...movement, deleted: true })
    if (movement.id === 'office') session = { ...session, state: { ...session.state, evidence_linked: false } }
  }
  if (screen === 'transaction_edit' && (nodeId === 'button_646'
    || destination === 'transaction' && nodeId !== 'button_645')) {
    session = clearLedgerFields(session, screen)
    destination = ledgerDetailRoute(movement?.id ?? 'office')
  }
  if (['office_split', 'transaction_split', 'transaction_location'].includes(screen)
    && destination && !['transaction_edit', 'transaction_delete'].includes(destination)
    && !['button_662', 'button_668', 'button_669'].includes(nodeId ?? '')) {
    session = clearLedgerFields(session, screen)
    if (screen === 'office_split' && ledger.splitDraft) destination = 'transaction_new'
  }
  return { session, destination }
}
