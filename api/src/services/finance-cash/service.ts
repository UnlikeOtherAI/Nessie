import { Prisma, type PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceCashPageSchema, type FinanceCashCommand, type FinanceCashQuery } from '@nessie/schemas/finance-cash'
import { FinanceNativeAccessError, prepareFinanceNativeAccess } from '../finance-native-access.js'
import { normalizeFinanceMoney } from '../finance-money/index.js'
import { cashRows } from './read.js'
import { changeCashTemplate } from './cash-templates.js'
import { changeCashAccount } from './accounts.js'
import { reverseCashEntry } from './reversal.js'
import { postToCashAccount } from './posting.js'
import { importBankSource, importLegacyBankLines } from './bank-import.js'
import { changeBankStatement, matchCashLine } from './bank-statements.js'
import { changeCashSchedule } from './schedules.js'
import { applyCashReceipt, postLegacyReceipt } from './receipts.js'
import { uploadCashReceipt, type CashReceiptUpload } from './receipt-upload.js'
import { cashCommandHash, closeCashCommand, openCashCommand } from './command-book.js'
import { cashDate, FinanceCashError } from './values.js'

type LedgerCommand = Exclude<FinanceCashCommand, CashReceiptUpload>

async function apply(
  tx: Prisma.TransactionClient, bookId: string, command: LedgerCommand, key: string, actorId: string,
) {
  switch (command.action) {
    case 'account': return (await tx.financeCashAccount.create({ data: {
      bookId, name: command.name, currency: command.opening.currency,
      opening: normalizeFinanceMoney(command.opening).amount, openedOn: cashDate(command.date),
    } })).id
    case 'renameAccount': case 'archiveAccount': case 'reactivateAccount': return changeCashAccount(tx, bookId, command)
    case 'createTemplate': case 'editTemplate': case 'archiveTemplate': return changeCashTemplate(tx, bookId, command)
    case 'reverseEntry': return reverseCashEntry(tx, bookId, command, key, { allowReceipt: false })
    case 'supplier': return (await tx.financeCashSupplier.create({
      data: { bookId, name: command.name, reference: command.reference },
    })).id
    case 'editReceipt': case 'postReceipt': case 'voidReceipt': case 'setReceiptLines':
    case 'matchReceipt': case 'detachReceipt': case 'categoriseReceipt':
      return applyCashReceipt(tx, bookId, command, key, actorId)
    case 'entry':
      if (command.receiptId && command.categoryId) throw new FinanceCashError('invalid')
      if (command.receiptId) return postLegacyReceipt(tx, bookId, command.receiptId, command, actorId)
      return postToCashAccount(tx, bookId, command, key, actorId)
    case 'transfer': case 'schedule': return postToCashAccount(tx, bookId, command, key)
    case 'editSchedule': case 'postScheduled': case 'stopSchedule': case 'pauseSchedule': case 'resumeSchedule':
    case 'skipSchedule': return changeCashSchedule(tx, bookId, command, new Date(), key)
    case 'import': return importLegacyBankLines(tx, bookId, command)
    case 'statementImport': return importBankSource(tx, bookId, actorId, command.source)
    case 'statementClose': case 'statementReopen': case 'statementCorrect': return changeBankStatement(tx, bookId, actorId, command)
    case 'match': return matchCashLine(tx, bookId, command, actorId, key)
    case 'preferences': return (await tx.financeCashBook.update({
      where: { id: bookId }, data: { currency: command.currency, preferencesRevision: { increment: 1 } },
    })).id
  }
}

const bankActions: ReadonlySet<FinanceCashCommand['action']> = new Set([
  'import', 'match', 'matchReceipt', 'detachReceipt', 'statementImport', 'statementClose', 'statementReopen', 'statementCorrect',
])

/** An upload stores its original, so it needs the file service. */
export async function saveFinanceCash(db: PrismaClient, actor: AuthorizedActionContext, key: string,
  command: LedgerCommand): Promise<{ key: string; resultId: string }>
export async function saveFinanceCash(db: PrismaClient, actor: AuthorizedActionContext, key: string,
  command: FinanceCashCommand, files: FileService): Promise<{ key: string; resultId: string }>
export async function saveFinanceCash(db: PrismaClient, actor: AuthorizedActionContext, key: string,
  command: FinanceCashCommand, files?: FileService) {
  if (command.action === 'receipt') {
    if (!files) throw new Error('A receipt upload needs the file service')
    return uploadCashReceipt(db, files, actor, key, command)
  }
  const action = bankActions.has(command.action) ? 'link' : 'create'
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action })
  const inputHash = cashCommandHash(command)
  try {
    return await db.$transaction(async tx => {
      const book = await openCashCommand(tx, access, key, inputHash)
      const resultId = book.replayed
        ?? await apply(tx, book.bookId, command, key, access.sponsorUserId)
      await closeCashCommand(tx, access, book, key, inputHash, resultId)
      return { key, resultId }
    }, { timeout: 30000 })
  } finally { await access.recheckDelivery(db) }
}

export async function readFinanceCash(db: PrismaClient, actor: AuthorizedActionContext, query: FinanceCashQuery) {
  const resourceType = 'finance_cash'
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType, action: 'view' })
  const { organizationId, teamId } = access
  try {
    const [write, reconcile] = await Promise.all([
      canUseFinanceCashAction(db, actor, 'create'), canUseFinanceCashAction(db, actor, 'link'),
    ])
    return await db.$transaction(async tx => {
      const book = await tx.financeCashBook.findUnique({ where: { organizationId_teamId: { organizationId, teamId } } })
      if (!book && (query.templateId || query.entryId || (query.area === 'transactions' && query.accountId))) throw new FinanceCashError('not_found')
      if (!book && query.area === 'schedules' && query.scheduleId) throw new FinanceCashError('not_found')
      const result = book ? await cashRows(tx, book.id, query) : { total: 0, rows: [] }
      return FinanceCashPageSchema.parse({ ...result, organizationId, teamId, area: query.area, read: true,
        write, reconcile, preferredCurrency: book?.currency ?? null, page: query.page })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  } finally { await access.recheckDelivery(db) }
}

export async function canUseFinanceCashAction(db: PrismaClient, actor: AuthorizedActionContext,
  action: 'create' | 'link') {
  try {
    const possible = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action })
    await possible.recheckDelivery(db)
    return true
  } catch (error) {
    if (error instanceof FinanceNativeAccessError
      && (error.reason === 'policy_denied' || error.reason === 'approval_required')) return false
    throw error
  }
}
