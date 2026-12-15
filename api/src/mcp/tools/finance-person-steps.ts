import { FINANCE_PERSON_CASH_PAGES, type FinancePageId,
  type FinancePersonCashAction } from '@nessie/schemas/finance-intents'
import { FinanceCashEffectOperations } from '@nessie/schemas/finance-cash'

import { readCashReceipt } from '../../services/finance-cash/receipts.js'
import { proposeBankMatch, proposeReceiptPosting, proposeStatementChange } from './finance-proposals.js'
import { proposeCashEffect } from './finance-cash-effect-proposals.js'
import { proposeScheduledPosting } from './finance-schedule-proposals.js'
import { readFinanceCash } from '../../services/finance-cash/service.js'
import { readFinancePayables } from '../../services/finance-payables/service.js'
import { admitAtRelease, FINANCE_CASH_VIEW, financePageUrl, financeRefusal, guardFinance, readCurrentSource,
  type FinanceToolSession } from './finance-access.js'

/**
 * A step only the person may take: the page where they take it and, when the
 * request names a saved record, that record as it stands now, so what they
 * review is the current revision rather than whatever the program last saw.
 * The handoff is navigation only: nothing is queued, so there is no pending
 * request to approve or expire, and completion shows in the record itself.
 */

export type FinanceHandoffSubject = {
  ledgerId?: string; documentId?: string; documentKind?: 'invoice' | 'credit'; settlementId?: string
  draftId?: string; supplierId?: string; billId?: string; receiptId?: string; statementId?: string; lineId?: string
  scheduleId?: string; entryId?: string; accountId?: string; templateId?: string; recordId?: string
  expectedRevision?: number; key?: string
}

/** Which named record each record page opens on. */
const PAGE_SUBJECT: Partial<Record<FinancePageId, keyof FinanceHandoffSubject>> = {
  draft: 'draftId', account: 'accountId', transaction: 'entryId', receipt: 'receiptId', supplier: 'supplierId',
  bankLine: 'lineId', statement: 'statementId', schedule: 'scheduleId', template: 'templateId', invoice: 'documentId',
  invoicePreparation: 'documentId', credit: 'documentId', creditPreparation: 'documentId',
  settlement: 'settlementId',
}
const query = { page: 1, search: '' }

const cashRecord = async (session: FinanceToolSession, subject: FinanceHandoffSubject) => {
  const { prisma } = session.context
  const { receiptId, statementId, lineId, scheduleId, entryId, accountId } = subject
  if (receiptId) return guardFinance(session, FINANCE_CASH_VIEW, async () => {
    const receipt = await readCashReceipt(prisma, session.scope, receiptId, 1,
      { write: false, post: false, void: false, link: false })
    return { kind: 'receipt', id: receipt.id, revision: receipt.revision, status: receipt.status,
      label: receipt.label, date: receipt.date, money: receipt.money }
  })
  const named = statementId
    ? ['statement', { ...query, area: 'reconciliation' as const, statementView: 'statements' as const, statementId }]
    : lineId ? ['bankLine', { ...query, area: 'reconciliation' as const, lineId }]
    : scheduleId ? ['schedule', { ...query, area: 'schedules' as const, scheduleId }]
    : entryId ? ['movement', { ...query, area: 'transactions' as const, entryId }]
    : accountId ? ['account', { ...query, area: 'accounts' as const, accountId }] : null
  if (!named) return null
  const [kind, request] = named as [string, Parameters<typeof readFinanceCash>[2]]
  const read = await readFinanceCash(prisma, session.actor, request)
  admitAtRelease(session, FINANCE_CASH_VIEW)
  const row = kind === 'account' ? read.selectedAccount ?? read.rows.find(item => item.id === accountId)
    : kind === 'movement' ? read.selectedEntry ?? read.rows[0] : read.rows[0]
  return row ? { kind, ...row } : null
}

const nativeRecord = async (session: FinanceToolSession, page: FinancePageId, subject: FinanceHandoffSubject) => {
  const { prisma } = session.context
  const { ledgerId, documentId, settlementId, draftId, supplierId, billId } = subject
  if (documentId && ledgerId) {
    const kind = subject.documentKind ?? (page.startsWith('credit') ? 'credit' as const : 'invoice' as const)
    return guardFinance(session,
      [{ resourceType: kind === 'invoice' ? 'finance_invoice' : 'finance_credit', action: 'view' }], async () =>
        page.endsWith('Preparation')
          ? { kind: 'preparation', ...await readCurrentSource(session,
            () => session.finance.reviewed().lifecycle.readPreparation(session.actor,
              { ledgerId, documentId, kind }), value => [value.number, value.state]) as Record<string, unknown> }
          : { kind, ...await session.finance.native().readers.getDocument(session.actor,
            { snapshot: { ledgerId }, kind, documentId }) })
  }
  if (settlementId && ledgerId) return guardFinance(session,
    [{ resourceType: 'finance_settlement', action: 'view' }], async () => ({ kind: 'settlement',
      ...await session.finance.native().settlements.getSettlement(session.actor,
        { snapshot: { ledgerId }, settlementId }) }))
  if (draftId) {
    const draft = await readCurrentSource(session, () => session.finance.drafts().get(session.actor, draftId),
      value => [value.id, value.revision])
    return { kind: 'draft', id: draft.id, revision: draft.revision, savedAt: draft.savedAt,
      preview: draft.preview, validation: draft.validation }
  }
  if (supplierId) {
    const payables = await readFinancePayables(prisma, session.actor, { supplierId, billId, page: 1 })
    admitAtRelease(session, FINANCE_CASH_VIEW)
    return { kind: 'supplier', supplier: payables.supplier, balances: payables.balances,
      bill: payables.selectedBill }
  }
  return null
}

export const financePersonStep = async (
  session: FinanceToolSession, operation: string, page: FinancePageId, subject: FinanceHandoffSubject = {},
) => {
  const key = PAGE_SUBJECT[page]
  const recordId = (key ? subject[key] : undefined) ?? subject.recordId
  let review: unknown = null
  // The current record is itself a read: only a program that may read Finance receives it.
  if (session.context.scopes.includes('finance_read')) {
    try { review = await cashRecord(session, subject) ?? await nativeRecord(session, page, subject) }
    catch (error) {
      const refusal = financeRefusal(error)
      if (!refusal) throw error
      review = { unavailable: refusal.code }
    }
  }
  const expected = subject.expectedRevision
  return {
    code: 'FINANCE_PERSON_REQUIRED',
    operation,
    completedBy: 'person' as const,
    performed: false,
    handoff: 'navigation_only' as const,
    page: await financePageUrl(session, page, typeof recordId === 'string' ? recordId : undefined),
    ...(review ? { review, reviewedAt: new Date().toISOString() } : {}),
    ...(typeof expected === 'number' ? { requestedRevision: expected } : {}),
    ...(subject.key ? { key: subject.key } : {}),
    error: 'Nothing was changed. The person completes this step in Finance, with its own review. Send them the page.',
  }
}

/** Dispatch supported proposals. Navigation-only steps leave the key unused. */
export const financeCashPersonStep = (
  session: FinanceToolSession, command: Record<string, unknown> & { action: FinancePersonCashAction }, key: string,
) => {
  if (command.action === 'postReceipt') return proposeReceiptPosting(session, key, command)
  if (command.action === 'matchGroup') return proposeBankMatch(session, key, command)
  if (command.action === 'statementImport' || command.action === 'statementClose'
    || command.action === 'statementReopen' || command.action === 'statementCorrect')
    return proposeStatementChange(session, key, command)
  if (command.action === 'postScheduled') return proposeScheduledPosting(session, key, command)
  if (command.action === 'entry' && command.receiptId)
    return financePersonStep(session, 'cash.postReceipt', 'receipt', { ...command, key } as FinanceHandoffSubject)
  if (Object.hasOwn(FinanceCashEffectOperations, command.action)) return proposeCashEffect(session, key, command)
  return financePersonStep(session, 'cash.' + command.action, FINANCE_PERSON_CASH_PAGES[command.action],
    { ...command, key } as FinanceHandoffSubject)
}
