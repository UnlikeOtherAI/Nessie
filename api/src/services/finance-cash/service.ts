import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceCashPageSchema, type FinanceCashCommand, type FinanceCashQuery } from '@nessie/schemas/finance-cash'
import { FinanceNativeAccessError, isFinanceNativePermissionRefusal,
  prepareFinanceNativeAccess, type FinanceNativeRequirement } from '../finance-native-access.js'
import { isFinanceProgramCashAction } from '@nessie/schemas/finance-intents'
import { pairedFinanceCredentialId } from '../finance-paired-access.js'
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
import { cashDate, FinanceCashError } from './values.js'
import { cashMutationTarget, recordCashMutation } from './mutation-record.js'

async function apply(
  tx: Prisma.TransactionClient, bookId: string, command: FinanceCashCommand, key: string, actorId: string,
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
    case 'receipt': case 'editReceipt': case 'postReceipt': case 'voidReceipt': case 'setReceiptLines':
    case 'matchReceipt': case 'detachReceipt':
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
const receiptEditActions: ReadonlySet<FinanceCashCommand['action']> = new Set(['receipt', 'editReceipt', 'setReceiptLines'])
const receiptReviewActions: ReadonlySet<FinanceCashCommand['action']> = new Set([
  'postReceipt', 'voidReceipt', 'matchReceipt', 'detachReceipt',
])
type CashAction = Extract<FinanceNativeRequirement, { resourceType: 'finance_cash' }>['action']

function cashCommandActions(command: FinanceCashCommand): CashAction[] {
  if (receiptEditActions.has(command.action)) return ['view', 'edit']
  if (receiptReviewActions.has(command.action) || (command.action === 'entry' && command.receiptId)) {
    if (command.action === 'voidReceipt') return ['view', 'revoke']
    return ['view', bankActions.has(command.action) ? 'link' : 'create']
  }
  return [bankActions.has(command.action) ? 'link' : 'create']
}

export async function saveFinanceCash(
  db: PrismaClient, actor: AuthorizedActionContext, key: string, command: FinanceCashCommand,
  approval?: {
    check: (tx: Prisma.TransactionClient, bookId: string, replaying: boolean) => Promise<void>
    complete: (tx: Prisma.TransactionClient, bookId: string, resultId: string) => Promise<void>
  },
) {
  if (pairedFinanceCredentialId(actor) && !isFinanceProgramCashAction(command.action))
    throw new FinanceNativeAccessError('person_required')
  const accesses = await Promise.all(cashCommandActions(command).map(action =>
    prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action }, undefined, { pairedPreparation: true })))
  const { organizationId, teamId, sponsorUserId: actorId } = accesses[0]!
  const inputHash = createHash('sha256').update(JSON.stringify(command)).digest('hex')
  try {
    return await db.$transaction(async tx => {
      // Also serializes the first write to an empty team's book.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-cash:' + organizationId + ':' + teamId},0))`
      for (const access of accesses) await access.lockForCommit(tx)
      for (const access of accesses) await access.consume(tx)
      const book = await tx.financeCashBook.upsert({ where: { organizationId_teamId: { organizationId, teamId } },
        update: {}, create: { organizationId, teamId }, select: { id: true } })
      const existing = await tx.financeCashMutation.findUnique({ where: { bookId_key: { bookId: book.id, key } } })
      if (existing && (existing.inputHash !== inputHash || existing.actorId !== actorId)) throw new FinanceCashError('conflict')
      await approval?.check(tx, book.id, Boolean(existing))
      const resultId = existing?.resultId ?? await apply(tx, book.id, command, key, actorId)
      if (!existing) await recordCashMutation(tx, { bookId: book.id, key, actorId, inputHash, resultId },
        command.action, cashMutationTarget(command.action, resultId))
      if (!existing) await approval?.complete(tx, book.id, resultId)
      for (const access of accesses) await access.consume(tx)
      return { key, resultId }
    }, { timeout: 30000 })
  } finally { for (const access of accesses) await access.recheckDelivery(db) }
}

export async function readFinanceCash(db: PrismaClient, actor: AuthorizedActionContext, query: FinanceCashQuery) {
  const resourceType = 'finance_cash'
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType, action: 'view' })
  const { organizationId, teamId } = access
  try {
    const [write, reconcile] = await Promise.all([
      canUseFinanceCashAction(db, actor, query.area === 'receipts' ? 'edit' : 'create'),
      canUseFinanceCashAction(db, actor, 'link'),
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
  action: Exclude<CashAction, 'view'>) {
  try {
    const possible = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action },
      undefined, { pairedPreparation: true })
    await possible.recheckDelivery(db)
    return true
  } catch (error) {
    if (isFinanceNativePermissionRefusal(error)) return false
    throw error
  }
}
