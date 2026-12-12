import { FinanceNativeActionSchema, FinanceNativeIdSchema } from '@nessie/schemas'
import { FinanceNativeRecoveredOperationSchema } from '@nessie/schemas/finance-native-transport'
import { FinanceCashBankMatchGroupCommandSchema, FinanceCashVoidReceiptSchema, FinanceCashCommandSchema,
  FinanceCashQuerySchema, FinanceCashStatementInputSchema,
  type FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { FinanceCashClassificationCommandSchema,
  FinanceCashLabelCommandSchema } from '@nessie/schemas/finance-cash-classification'
import { FINANCE_PERSON_CASH_ACTIONS, FINANCE_PROGRAM_CASH_ACTIONS, isFinanceProgramCashAction,
  type FinancePersonCashAction } from '@nessie/schemas/finance-intents'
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
import { financeNativeRequirement } from '../../services/finance-native-core/transaction.js'
import { McpImageResult, type McpToolDefinition } from '../tool-context.js'
import { admitAtRelease, FINANCE_CASH_VIEW as view, financePageUrl, financeRefusal, financeTool, guardFinance,
  PREPARATION, type FinanceToolSession } from './finance-access.js'
import { financeCashPersonStep } from './finance-person-steps.js'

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

const CashSaveModeSchema = z.enum(['default', 'match_group', 'void_draft'])
const OperationReadModeSchema = z.enum(['change', 'cash_operation', 'native'])
const ReceiptReadModeSchema = z.enum(['detail', 'category', 'matches', 'file'])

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
    name: 'nessie_finance_cash_save', title: 'Prepare or save a cash record', effect: 'write',
    description: 'Save a cash book change (`mode`: default) for ' + FINANCE_PROGRAM_CASH_ACTIONS.join(', ')
      + ', or open a person proposal for ' + FINANCE_PERSON_CASH_ACTIONS.join(', ') + '. '
      + 'Use `mode`: match_group to directly link/clear entries on an open bank line, or `mode`: void_draft to void an unposted receipt. '
      + 'Use a new UUID `key` per change and repeat it only to retry.',
    inputSchema: {
      key: id,
      mode: CashSaveModeSchema.optional(),
      command: z.union([
        FinanceCashCommandSchema,
        FinanceCashBankMatchGroupCommandSchema,
        FinanceCashVoidReceiptSchema.omit({ date: true }),
      ]),
    },
    scopes: (input) => (input.mode === 'match_group' || input.mode === 'void_draft')
      ? ['finance_read', 'finance_write'] : ['finance_write'],
    run: (session, input) => {
      const mode = CashSaveModeSchema.parse(input.mode ?? 'default')
      if (mode === 'match_group') {
        return saveFinanceCash(session.context.prisma, session.actor, id.parse(input.key),
          FinanceCashBankMatchGroupCommandSchema.parse(input.command))
      }
      if (mode === 'void_draft') {
        return saveFinanceCash(session.context.prisma, session.actor, id.parse(input.key),
          FinanceCashVoidReceiptSchema.omit({ date: true }).parse(input.command))
      }
      return saveCash(session, input.key as string, FinanceCashCommandSchema.parse(input.command))
    },
  }),
  financeTool({
    name: 'nessie_finance_operation_get', title: 'Check a saved change or recorded Finance operation', effect: 'read',
    description: 'Check whether an operation was committed: `mode` change (default; your own cash/classification/reporting/export `key`), '
      + 'cash_operation (team cash/bill operation by original `key`), or native (invoice/settlement/native operation by `ledgerId`, `key` and `action`).',
    inputSchema: {
      mode: OperationReadModeSchema.optional(),
      key: z.union([id, FinanceCashRecoveryKeySchema]),
      ledgerId: FinanceNativeIdSchema.optional(),
      action: FinanceNativeActionSchema.optional(),
    },
    scopes: ['finance_read'],
    run: (session, input) => {
      const mode = OperationReadModeSchema.parse(input.mode ?? 'change')
      if (mode === 'cash_operation') {
        return readFinanceCashSuccessorOperation(session.context.prisma, session.actor,
          FinanceCashRecoveryKeySchema.parse(input.key), session.beforeRelease)
      }
      if (mode === 'native') {
        const ledgerId = FinanceNativeIdSchema.parse(input.ledgerId)
        const key = FinanceNativeIdSchema.parse(input.key)
        const action = FinanceNativeActionSchema.parse(input.action)
        const { resourceType } = financeNativeRequirement(action)
        return guardFinance(session, [{ resourceType, action: 'view' } as FinanceNativeRequirement], async () =>
          FinanceNativeRecoveredOperationSchema.parse(await session.finance.native().recoverFinanceNativeOperation(
            session.context.prisma, session.actor, { ledgerId, key, action })))
      }
      admitAtRelease(session, view)
      return readFinanceCashChange(session.context.prisma, session.actor, id.parse(input.key), session.beforeRelease)
    },
  }),
  financeTool({
    name: 'nessie_finance_receipt_get', title: 'Read a receipt, category, matches or cash file', effect: 'read',
    description: 'Read receipt or bank statement data: `mode` detail (default; pass `receiptId`, optional `historyPage`), '
      + 'category (`receiptId` saved/suggested category), matches (`source`: receipt|entry, `recordId`, `page`), '
      + 'or file (`kind`: receipt|statement, `recordId` original file up to 5 MB).',
    inputSchema: {
      mode: ReceiptReadModeSchema.optional(),
      receiptId: id.optional(),
      historyPage: page.optional(),
      source: z.enum(['receipt', 'entry']).optional(),
      kind: z.enum(['receipt', 'statement']).optional(),
      recordId: id.optional(),
      page: page.optional(),
    },
    scopes: ['finance_read'],
    run: (session, input) => {
      const mode = ReceiptReadModeSchema.parse(input.mode ?? 'detail')
      if (mode === 'category') {
        return guardFinance(session, view, () => readCashReceiptCategory(session.finance.receiptReader(),
          session.actor, id.parse(input.receiptId), session.context.scopes.includes('finance_write')))
      }
      if (mode === 'matches') {
        return guardFinance(session, view, () => readCashReceiptMatches(
          session.context.prisma, session.scope, z.enum(['receipt', 'entry']).parse(input.source),
          id.parse(input.recordId), page.parse(input.page)))
      }
      if (mode === 'file') {
        return readOriginal(session, z.enum(['receipt', 'statement']).parse(input.kind), id.parse(input.recordId))
      }
      return readReceipt(session, id.parse(input.receiptId), page.parse(input.historyPage))
    },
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
    name: 'nessie_finance_classification_save', title: 'Save a category/tag or categorise a movement', effect: 'write',
    description: 'Pass `label` to create, rename, archive or restore a cash category/tag, OR pass `entryId` with `classification` '
      + 'to set a movement’s category split and tags (must sum to movement or be empty; name current revision). Use a new UUID `key` per change.',
    inputSchema: {
      key: id,
      label: FinanceCashLabelCommandSchema.optional(),
      entryId: id.optional(),
      classification: FinanceCashClassificationCommandSchema.optional(),
    },
    scopes: ['finance_write'],
    run: (session, input) => {
      if (input.label !== undefined) {
        return saveCashClassificationChange(session.context.prisma, session.actor,
          id.parse(input.key), { label: FinanceCashLabelCommandSchema.parse(input.label) })
      }
      return saveCashClassificationChange(session.context.prisma, session.actor,
        id.parse(input.key), {
          entryId: id.parse(input.entryId).toLowerCase(),
          classification: FinanceCashClassificationCommandSchema.parse(input.classification),
        })
    },
  }),
]
