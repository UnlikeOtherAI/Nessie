import { Prisma, type PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceCashPageSchema, type FinanceCashCommand, type FinanceCashQuery } from '@nessie/schemas/finance-cash'
import { checkFinanceCashActions, FinanceNativeAccessError, isFinanceNativePermissionRefusal, prepareFinanceNativeAccess } from '../finance-native-access.js'
import { isFinanceProgramCashAction } from '@nessie/schemas/finance-intents'
import { pairedFinanceCredentialId } from '../finance-paired-access.js'
import { normalizeFinanceMoney } from '../finance-money/index.js'
import { cashRows } from './read.js'
import { changeCashTemplate } from './cash-templates.js'
import { changeCashAccount } from './accounts.js'
import { saveCashSupplier } from './suppliers.js'
import { reverseCashEntry } from './reversal.js'
import { postToCashAccount } from './posting.js'
import { importBankSource, importLegacyBankLines } from './bank-import.js'
import { withBankOriginal } from './bank-original.js'
import { changeBankStatement, matchCashLine } from './bank-statements.js'
import { changeCashSchedule } from './schedules.js'
import { applyCashReceipt, postLegacyReceipt } from './receipts.js'
import { uploadCashReceipt, type CashReceiptUpload } from './receipt-upload.js'
import { cashCommandHash, closeCashCommand, openCashCommand, prepareCashActions, type CashAction } from './command-book.js'
import { cashDate, FinanceCashError } from './values.js'
import {
  financeBookKeyWhere,
  resolveFinanceEntityKey,
  type FinanceEntityRef,
  type FinanceTenantScope,
} from '../finance-entities/scope.js'

type LedgerCommand = Exclude<FinanceCashCommand, CashReceiptUpload | { action: 'statementImport' }>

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
    case 'supplier': return saveCashSupplier(tx, bookId, command)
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
    case 'statementClose': case 'statementReopen': case 'statementCorrect': return changeBankStatement(tx, bookId, actorId, command)
    case 'match': case 'matchGroup': return matchCashLine(tx, bookId, command, actorId, key)
    case 'preferences': return (await tx.financeCashBook.update({
      where: { id: bookId }, data: { currency: command.currency, preferencesRevision: { increment: 1 } },
    })).id
  }
}

const bankActions: ReadonlySet<FinanceCashCommand['action']> = new Set([
  'import', 'match', 'matchGroup', 'matchReceipt', 'detachReceipt', 'statementImport', 'statementClose', 'statementReopen',
  'statementCorrect',
])
const receiptEditActions: ReadonlySet<FinanceCashCommand['action']> = new Set(['receipt', 'editReceipt', 'setReceiptLines'])
const receiptReviewActions: ReadonlySet<FinanceCashCommand['action']> = new Set([
  'postReceipt', 'voidReceipt', 'matchReceipt', 'detachReceipt',
])
function cashCommandActions(command: FinanceCashCommand): CashAction[] {
  if (command.action === 'categoriseReceipt') return command.entryId ? ['view', 'edit', 'create'] : ['view', 'edit']
  if (command.action === 'matchGroup') return ['view', 'link']
  if (receiptEditActions.has(command.action)) return ['view', 'edit']
  if (receiptReviewActions.has(command.action) || (command.action === 'entry' && command.receiptId)) {
    if (command.action === 'voidReceipt') return ['view', 'revoke']
    return ['view', bankActions.has(command.action) ? 'link' : 'create']
  }
  return [bankActions.has(command.action) ? 'link' : 'create']
}

export async function saveFinanceCash(
  db: PrismaClient, actor: AuthorizedActionContext, key: string, command: FinanceCashCommand,
  files?: FileService | null,
  approval?: {
    check: (tx: Prisma.TransactionClient, bookId: string, replaying: boolean) => Promise<void>
    complete: (tx: Prisma.TransactionClient, bookId: string, resultId: string) => Promise<void>
  },
  entity?: FinanceEntityRef,
) {
  const draftVoid = command.action === 'voidReceipt' && !command.date
  if (pairedFinanceCredentialId(actor) && !isFinanceProgramCashAction(command.action) && !draftVoid && command.action !== 'matchGroup')
    throw new FinanceNativeAccessError('person_required')
  const accesses = await prepareCashActions(db, actor, cashCommandActions(command), { draftVoid })
  try {
    if (command.action === 'receipt') {
      if (!files) throw new Error('Receipt file storage is unavailable')
      return await uploadCashReceipt(db, files, actor, key, command, accesses, entity)
    }
    const inputHash = cashCommandHash(command)
    const commit = async (tx: Prisma.TransactionClient, applyCommand: (bookId: string) => Promise<string>) => {
      const book = await openCashCommand(tx, accesses, key, inputHash, entity)
      await approval?.check(tx, book.bookId, Boolean(book.replayed))
      const resultId = book.replayed ?? await applyCommand(book.bookId)
      await closeCashCommand(tx, accesses, book, key, inputHash, resultId, command.action, approval?.complete)
      return { key, resultId }
    }
    const access = accesses[0]!
    if (command.action === 'statementImport') return await withBankOriginal(db, files, actor, {
      organizationId: access.organizationId, teamId: access.teamId,
    }, (tx, attachOriginal) => commit(tx, bookId =>
      importBankSource(tx, bookId, access.sponsorUserId, command.source, attachOriginal)))
    return await db.$transaction(tx => commit(tx, bookId =>
      apply(tx, bookId, command, key, access.sponsorUserId)), { timeout: 30000 })
  } finally { for (const access of accesses) await access.recheckDelivery(db) }
}

export async function readFinanceCash(db: PrismaClient, actor: AuthorizedActionContext, query: FinanceCashQuery,
  entity?: Pick<FinanceTenantScope, 'entityKey' | 'entityId'>) {
  const resourceType = 'finance_cash'
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType, action: 'view' })
  const { organizationId, teamId } = access
  try {
    const writeAction = query.area === 'receipts' ? 'edit' : 'create'
    const isHuman = actor.actor.actorType === 'user' && !actor.actionContext.agentId && !actor.actionContext.toolId
    const [write, reconcile] = isHuman
      ? await checkFinanceCashActions(db, actor, [writeAction, 'link'] as const)
          .then(flags => [flags[writeAction], flags.link] as const)
      : await Promise.all([
          canUseFinanceCashAction(db, actor, writeAction),
          canUseFinanceCashAction(db, actor, 'link'),
        ])
    return await db.$transaction(async tx => {
      const resolved = await resolveFinanceEntityKey(
        tx,
        { organizationId, teamId },
        entity?.entityId ?? entity?.entityKey,
      )
      const book = await tx.financeCashBook.findUnique({
        where: financeBookKeyWhere({ organizationId, teamId, entityKey: resolved.entityKey }),
      })
      if (!book && (query.templateId || query.entryId ||
        (query.area === 'transactions' || query.area === 'reconciliation') && query.accountId)) {
        throw new FinanceCashError('not_found')
      }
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
