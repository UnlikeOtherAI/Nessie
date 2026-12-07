import { FinanceCashBankMatchGroupCommandSchema, FinanceCashVoidReceiptSchema, FinanceCashCommandSchema,
  FinanceCashQuerySchema, FinanceCashStatementInputSchema,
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
      () => readBankStatementOriginal(prisma, session.scope, recordId, session.context.fileService))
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
      + 'voiding, scheduled posting, statement changes and grouped bank matching return a proposal for the person. '
      + 'Transfers record cash book entries only. For postScheduled pass the current revision and expected due date. '
      + 'Use nessie_finance_proposal_get or repeat the original command and key to check the outcome. Person actions: '
      + FINANCE_PERSON_CASH_ACTIONS.join(', ') + '.',
    inputSchema: { key: id, command: FinanceCashCommandSchema },
    scopes: ['finance_write'],
    run: (session, input) =>
      saveCash(session, input.key as string, FinanceCashCommandSchema.parse(input.command)),
  }),
  financeTool({
    name: 'nessie_finance_cash_match_group', title: 'Save bank reconciliation links', effect: 'write',
    description: 'Match or clear a group of existing cash entries on an open bank line. Supply the currently linked '
      + 'entry IDs as expectedEntryIds and use an empty entryIds list to clear. Use a new key for each change.',
    inputSchema: { key: id, command: FinanceCashBankMatchGroupCommandSchema },
    scopes: ['finance_read', 'finance_write'],
    run: (session, input) => saveFinanceCash(session.context.prisma, session.actor, id.parse(input.key),
      FinanceCashBankMatchGroupCommandSchema.parse(input.command)),
  }),
  financeTool({
    name: 'nessie_finance_receipt_void_draft', title: 'Void an unposted receipt', effect: 'write',
    description: 'Void an unposted receipt using its current revision. Use a new key for each change.',
    inputSchema: { key: id, command: FinanceCashVoidReceiptSchema.omit({ date: true }) },
    scopes: ['finance_read', 'finance_write'],
    run: (session, input) => saveFinanceCash(session.context.prisma, session.actor, id.parse(input.key),
      FinanceCashVoidReceiptSchema.omit({ date: true }).parse(input.command)),
  }),
  financeTool({
    name: 'nessie_finance_change_get', title: 'Check a saved change', effect: 'read',
    description: 'After a lost answer, learn whether a change you sent with this `key` was committed, for cash '
      + 'records, categories, tags, movement splits, reporting settings, rates and report exports. Uncommitted is '
      + 'not proof of refusal: repeat the same change with the same key.',
    inputSchema: { key: id },
    scopes: ['finance_read'],
    run: (session, input) => {
      admitAtRelease(session, view)
      return readFinanceCashChange(session.context.prisma, session.actor, input.key as string, session.beforeRelease)
    },
  }),
  financeTool({
    name: 'nessie_finance_cash_operation_get', title: 'Look up a team cash operation', effect: 'read',
    description: 'Read a cash or supplier bill operation by its original key in the selected team. '
      + 'Requires the team’s Finance operation recovery grant and current access to the underlying record. '
      + 'Returns the recorded effect reference and time. Use nessie_finance_change_get for your own changes.',
    inputSchema: { key: FinanceCashRecoveryKeySchema },
    scopes: ['finance_read'],
    run: (session, input) => readFinanceCashSuccessorOperation(session.context.prisma, session.actor,
      FinanceCashRecoveryKeySchema.parse(input.key), session.beforeRelease),
  }),
  financeTool({
    name: 'nessie_finance_receipt_get', title: 'Read a receipt', effect: 'read',
    description: 'Read one receipt: its facts, lines, status, the movement it is posted or matched to and its '
      + 'history, with the revision a change must name.',
    inputSchema: { receiptId: id, historyPage: page },
    scopes: ['finance_read'],
    run: (session, input) => readReceipt(session, input.receiptId as string, input.historyPage as number),
  }),
  financeTool({
    name: 'nessie_finance_receipt_category_get', title: 'Read a receipt category', effect: 'read',
    description: 'Read the saved category, the latest suggested category and facts read from the original receipt.',
    inputSchema: { receiptId: id }, scopes: ['finance_read'],
    run: (session, input) => guardFinance(session, view, () => readCashReceiptCategory(session.finance.receiptReader(),
      session.actor, input.receiptId as string, session.context.scopes.includes('finance_write'))),
  }),
  financeTool({
    name: 'nessie_finance_receipt_category_suggest', title: 'Suggest a receipt category', effect: 'write',
    description: 'Ask the team’s configured model to read the original. Review the suggestion and discrepancies before '
      + 'saving a category with categoriseReceipt and the current revision. Set retry to repeat a failed reading.',
    inputSchema: { receiptId: id, retry: z.boolean().default(false) }, scopes: ['finance_read', 'finance_write'],
    run: (session, input) => guardFinance(session, viewAndEdit, async () => {
      const models = session.finance.receiptReader()
      const receiptId = input.receiptId as string
      await suggestCashReceiptCategory(models, session.actor, receiptId, input.retry === true)
      return readCashReceiptCategory(models, session.actor, receiptId)
    }, PREPARATION),
  }),
  financeTool({
    name: 'nessie_finance_receipt_match_list', title: 'List receipt match candidates', effect: 'read',
    description: 'For an unposted receipt, list the saved movements it could be matched to; for a movement '
      + '(source "entry"), the receipts.',
    inputSchema: { source: z.enum(['receipt', 'entry']), recordId: id, page },
    scopes: ['finance_read'],
    run: (session, input) => guardFinance(session, view, () => readCashReceiptMatches(
      session.context.prisma, session.scope, input.source as 'receipt' | 'entry', input.recordId as string,
      input.page as number)),
  }),
  financeTool({
    name: 'nessie_finance_statement_review', title: 'Check a bank statement file', effect: 'read',
    description: 'Parse a bank CSV (reference, date, description, amount) against one account and report its rows, '
      + 'duplicates and problems before import.',
    inputSchema: { source: FinanceCashStatementInputSchema },
    scopes: ['finance_read'],
    run: async (session, input) => ({
      review: await guardFinance(session, view, () => reviewBankStatement(session.context.prisma,
        session.scope, FinanceCashStatementInputSchema.parse(input.source))),
      importPage: await financePageUrl(session, 'reconciliation'),
    }),
  }),
  financeTool({
    name: 'nessie_finance_file_get', title: 'Read a saved cash file', effect: 'read',
    description: 'Read the original file saved with a receipt (up to 5 MB) or an imported bank statement.',
    inputSchema: { kind: z.enum(['receipt', 'statement']), recordId: id },
    scopes: ['finance_read'],
    run: (session, input) =>
      readOriginal(session, input.kind as 'receipt' | 'statement', input.recordId as string),
  }),
  financeTool({
    name: 'nessie_finance_classification_get', title: 'Read categories and tags', effect: 'read',
    description: 'Read the cash categories and tags. Pass entryId to also read that movement’s current split, tags '
      + 'and history, with the revision a change must name.',
    inputSchema: { entryId: id.optional(), before: z.number().int().positive().optional() },
    scopes: ['finance_read'],
    run: (session, input) => {
      admitAtRelease(session, view)
      return readCashClassification(session.context.prisma, session.actor, input.entryId
        ? { entryId: input.entryId as string, before: input.before as number | undefined } : undefined)
    },
  }),
  financeTool({
    name: 'nessie_finance_label_save', title: 'Save a category or tag', effect: 'write',
    description: 'Create, rename, archive or restore a cash category or tag. Use a new UUID `key` per change.',
    inputSchema: { key: id, command: FinanceCashLabelCommandSchema },
    scopes: ['finance_write'],
    run: (session, input) => saveCashClassificationChange(session.context.prisma, session.actor,
      input.key as string, { label: FinanceCashLabelCommandSchema.parse(input.command) }),
  }),
  financeTool({
    name: 'nessie_finance_classification_save', title: 'Categorise a movement', effect: 'write',
    description: 'Set a movement’s category split and tags. The split must add up to the movement, or be empty. '
      + 'Name the current revision (0 when none). Use a new UUID `key` per change.',
    inputSchema: { key: id, entryId: id, command: FinanceCashClassificationCommandSchema },
    scopes: ['finance_write'],
    run: (session, input) => saveCashClassificationChange(session.context.prisma, session.actor,
      input.key as string, { entryId: (input.entryId as string).toLowerCase(),
        classification: FinanceCashClassificationCommandSchema.parse(input.command) }),
  }),
  financeTool({
    name: 'nessie_finance_payable_get', title: 'Read supplier bills', effect: 'read',
    description: 'Read one supplier’s bills, balances by currency and, with billId, that bill’s credits, payments '
      + 'and reversals. The person records every bill change in Finance.',
    inputSchema: { query: FinancePayableQuerySchema },
    scopes: ['finance_read'],
    run: async (session, input) => {
      const query = FinancePayableQuerySchema.parse(input.query)
      admitAtRelease(session, view)
      return {
        ...await readFinancePayables(session.context.prisma, session.actor, query),
        changes: await financePersonStep(session, 'payable.bill', 'supplier', { recordId: query.supplierId }),
      }
    },
  }),
]
