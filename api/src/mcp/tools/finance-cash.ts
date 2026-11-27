import { FinanceCashCommandSchema, FinanceCashQuerySchema, FinanceCashStatementInputSchema,
  type FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { FinanceCashClassificationCommandSchema,
  FinanceCashLabelCommandSchema } from '@nessie/schemas/finance-cash-classification'
import { FINANCE_PERSON_CASH_ACTIONS, FINANCE_PROGRAM_CASH_ACTIONS, isFinanceProgramCashAction,
  type FinancePersonCashAction } from '@nessie/schemas/finance-intents'
import { FinancePayableQuerySchema } from '@nessie/schemas/finance-payables'
import { z } from 'zod'

import { readFinanceCashChange } from '../../services/finance-cash/change-read.js'
import { readFinanceCashSuccessorOperation } from '../../services/finance-cash/successor-read.js'
import { FinanceCashRecoveryKeySchema } from '@nessie/schemas/finance-cash-recovery'
import { readCashClassification } from '../../services/finance-cash/classification-read.js'
import { saveCashClassificationChange } from '../../services/finance-cash/classification-write.js'
import { readCashReceiptMatches } from '../../services/finance-cash/receipt-matching.js'
import { readCashReceiptCategory, suggestCashReceiptCategory } from '../../services/finance-cash/receipt-suggestion.js'
import { readCashReceipt, readCashReceiptOriginal } from '../../services/finance-cash/receipts.js'
import { canUseFinanceCashAction, readFinanceCash, saveFinanceCash } from '../../services/finance-cash/service.js'
import { readBankStatementOriginal, reviewBankStatement } from '../../services/finance-cash/statement-read.js'
import { FinanceCashError } from '../../services/finance-cash/values.js'
import { FinanceSupplierConflict } from '../../services/finance-cash/suppliers.js'
import type { FinanceNativeRequirement } from '../../services/finance-native-access.js'
import { readFinancePayables } from '../../services/finance-payables/service.js'
import { McpImageResult, type McpToolDefinition } from '../tool-context.js'
import { admitAtRelease, FINANCE_CASH_VIEW as view, financePageUrl, financeRefusal, financeTool, guardFinance,
  PREPARATION, type FinanceToolSession } from './finance-access.js'
import { financeCashPersonStep, financePersonStep } from './finance-person-steps.js'

const id = z.string().uuid()
const page = z.number().int().min(1).max(1000000).default(1)
const viewAndLink: FinanceNativeRequirement[] = [...view, { resourceType: 'finance_cash', action: 'link' }]
const viewAndEdit: FinanceNativeRequirement[] = [...view, { resourceType: 'finance_cash', action: 'edit' }]

const saveCash = async (session: FinanceToolSession, key: string, command: FinanceCashCommand) => {
  if (!isFinanceProgramCashAction(command.action))
    return financeCashPersonStep(session, { ...command, action: command.action as FinancePersonCashAction }, key)
  try {
    return await saveFinanceCash(session.context.prisma, session.actor, key, command, session.context.fileService)
  } catch (error) {
    if (error instanceof FinanceSupplierConflict && error.supplierId) {
      const supplierId = await guardFinance(session, view, async () => error.supplierId)
      return { ...financeRefusal(error), supplierId, page: await financePageUrl(session, 'supplier', supplierId) }
    }
    if (!(error instanceof FinanceCashError) || error.code !== 'duplicate_receipt' || !error.relatedReceiptId)
      throw error
    // Which receipt already holds these bytes is itself a receipt read.
    const receiptId = await guardFinance(session, view, async () => error.relatedReceiptId)
    return { ...financeRefusal(error), receiptId }
  }
}

const readOriginal = async (session: FinanceToolSession, kind: 'receipt' | 'statement', recordId: string) => {
  const { prisma } = session.context
  if (kind === 'statement') {
    const file = await guardFinance(session, view,
      () => readBankStatementOriginal(prisma, session.scope, recordId))
    const bytes = Buffer.from(file.original)
    return { filename: file.filename, mime: 'text/csv', byteLength: bytes.length, base64: bytes.toString('base64') }
  }
  const file = await guardFinance(session, view,
    () => readCashReceiptOriginal(prisma, session.scope, recordId, session.context.fileService))
  const bytes = Buffer.from(file.original)
  const metadata = { filename: file.filename, mime: file.mime, byteLength: bytes.length }
  return file.mime.startsWith('image/')
    ? new McpImageResult(metadata, { type: 'image', data: bytes.toString('base64'), mimeType: file.mime })
    : { ...metadata, base64: bytes.toString('base64') }
}

const readReceipt = (session: FinanceToolSession, receiptId: string, historyPage: number) =>
  guardFinance(session, view, async () => {
    const { prisma, scopes } = session.context
    const may = async (action: 'edit' | 'link') => scopes.includes('finance_write')
      && canUseFinanceCashAction(prisma, session.actor, action)
    const [write, link] = await Promise.all([may('edit'), may('link')])
    return readCashReceipt(prisma, session.scope, receiptId, historyPage, { write, link, post: false, void: false })
  })

export const financeCashTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_cash_list', title: 'List cash records', effect: 'read',
    description: 'Read one area of the selected team’s cash book, a page at a time: accounts (with balances), '
      + 'transactions, receipts, suppliers, reconciliation (statements, bank lines and match candidates through '
      + 'statementView, lineId, statementId or candidateFor), schedules, templates or preferences. The same filters '
      + 'and rows as Finance. `write` and `reconcile` say what you may prepare.',
    inputSchema: { query: FinanceCashQuerySchema },
    scopes: ['finance_read'],
    run: (session, input) => {
      admitAtRelease(session, view)
      return readFinanceCash(session.context.prisma, session.actor, FinanceCashQuerySchema.parse(input.query))
    },
  }),
  financeTool({
    name: 'nessie_finance_cash_save', title: 'Prepare a cash record', effect: 'write',
    description: 'Save a cash book change the person can see and undo: ' + FINANCE_PROGRAM_CASH_ACTIONS.join(', ')
      + '. A receipt takes the original PDF, JPEG or PNG as base64. Use a new UUID `key` per change and repeat it '
      + 'only to retry that same change. Account openings, entries, transfers, entry reversals, receipt posting or '
      + 'voiding, and scheduled posting return a proposal for the person to approve. Transfers record cash book entries '
      + 'only. For postScheduled pass the current schedule revision and expected due date. Use '
      + 'nessie_finance_proposal_get or repeat the original command and key to check the outcome. Person actions: '
      + FINANCE_PERSON_CASH_ACTIONS.join(', ') + '.',
