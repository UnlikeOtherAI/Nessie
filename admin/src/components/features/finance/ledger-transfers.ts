import { financeField, type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'
import { financeAccount, financeAccounts, financeMovement, ledgerMinor, ledgerDate, ledgerFailure, updateLedger,
  ledgerDraftId, finishLedgerDraft, clearLedgerFields } from './ledger-model'
import { commitLedgerTransferRecord as commitLedgerTransfer, retireLedgerTransfer } from './ledger-mutation'
import { ledgerAccountOption, ledgerAccountFromOption, movementLocked } from './ledger-transactions'

export const ledgerTransferFields = (screen: string, session: FinanceSession): Record<string, string> => {
  if (screen !== 'transfer_new') return {}
  const draft = session.records.ledger.transferReview
  if (!draft) {
    const accounts = financeAccounts(session).filter(item => !item.archived)
    const from = accounts.find(item => item.id === 'main') ?? accounts[0]
    const to = accounts.find(item => item.id === 'eur' && item.id !== from?.id)
      ?? accounts.find(item => item.id !== from?.id)
    return { select_677: from ? ledgerAccountOption(session, from.id) : '',
      select_678: to ? ledgerAccountOption(session, to.id) : '' }
  }
  return { select_677: ledgerAccountOption(session, draft.fromId), select_678: ledgerAccountOption(session, draft.toId),
    input_680: draft.sent, input_681: draft.received, input_683: draft.fee, input_684: draft.date }
}
export { commitLedgerTransferRecord as commitLedgerTransfer } from './ledger-mutation'
export const reduceLedgerTransfers = (command: FinanceCommand, result: FinanceTransition): FinanceTransition => {
  let { session, destination } = result
  const { screen, nodeId } = command
  const ledger = session.records.ledger
  if (screen === 'transaction_delete' && nodeId === 'finance-retire-transfer') {
    const movement = financeMovement(session, ledger.selectedMovementId)
    if (!movement?.transferId) return ledgerFailure(session, screen, 'review')
    session = retireLedgerTransfer(session, movement.transferId)
    return { session, destination: 'transactions' }
  }
  if (screen === 'transfer' && nodeId === 'button_696') {
    const transfer = ledger.transfers[ledger.selectedTransferId]
    const lockedId = transfer?.movementIds.find(id => movementLocked(session, id))
    if (lockedId) return { session: updateLedger(session, { selectedMovementId: lockedId,
      transferReview: undefined }), destination: 'locked_transaction' }
  }
  const get = (id: string, fallback = '') => financeField(session, screen, id,
    ledgerTransferFields(screen, session)[id] ?? fallback)
  if (screen === 'transfer_new' && nodeId === 'button_687' || screen === 'card_payment' && nodeId === 'button_2916') {
    const card = screen === 'card_payment'
    const from = card ? financeAccount(session, 'main') : ledgerAccountFromOption(session, get('select_677', ledgerAccountOption(session, 'main')))
    const to = card ? financeAccount(session, 'card') : ledgerAccountFromOption(session, get('select_678', ledgerAccountOption(session, 'eur')))
    if (!from || !to || from.id === to.id || from.archived || to.archived) return ledgerFailure(session, screen, 'account')
    const sent = get(card ? 'input_2913' : 'input_680', '100.00')
    const received = from.currency === to.currency ? sent : get('input_681', '115.00')
    const fee = card ? '0.00' : get('input_683', '2.50'), date = get(card ? 'input_2914' : 'input_684', card ? '2026-11-04' : '2026-10-31')
    if (ledgerMinor(sent, from.currency) === undefined || ledgerMinor(sent, from.currency)! <= 0
      || ledgerMinor(received, to.currency) === undefined || ledgerMinor(received, to.currency)! <= 0
      || ledgerMinor(fee, from.currency) === undefined || ledgerMinor(fee, from.currency)! < 0) return ledgerFailure(session, screen, 'amount')
    if (!ledgerDate(date)) return ledgerFailure(session, screen, 'date')
    session = updateLedger(session, { transferReview: { ...ledger.transferReview,
      id: ledgerDraftId(session, screen), fromId: from.id,
      toId: to.id, sent, received, fee, date, movementIds: [] }, error: undefined })
  }
  if (screen === 'transfer_confirm' && nodeId === 'button_690' || screen === 'card_payment_review' && nodeId === 'button_2919') {
    const draft = ledger.transferReview
    if (!draft) return ledgerFailure(session, screen, 'review')
    const scope = screen === 'transfer_confirm' ? 'transfer_new' : 'card_payment'
    if (ledger.submissions[scope] !== draft.id) session = commitLedgerTransfer(session, draft)
    session = finishLedgerDraft(session, scope, draft.id)
  }
  if (['transfer_new', 'card_payment'].includes(screen) && destination
    && !['transfer_confirm', 'card_payment_review'].includes(destination)) {
    session = clearLedgerFields(updateLedger(session, { transferReview: undefined, error: undefined }), screen)
  }
  return { session, destination }
}
