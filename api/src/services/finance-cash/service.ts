import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceCashPageSchema, type FinanceCashCommand, type FinanceCashQuery } from '@nessie/schemas/finance-cash'
import { FinanceNativeAccessError, prepareFinanceNativeAccess } from '../finance-native-access.js'
import { normalizeFinanceMoney } from '../finance-money/index.js'
import { cashRows } from './read.js'
import { changeCashSchedule, postToCashAccount } from './posting.js'
import { importBankSource, importLegacyBankLines } from './bank-import.js'
import { changeBankStatement, matchCashLine } from './bank-statements.js'
import { cashDate, dayString, entryAmount, FinanceCashError, receiptBytes } from './values.js'

async function apply(
  tx: Prisma.TransactionClient, bookId: string, command: FinanceCashCommand, key: string, actorId: string,
) {
  switch (command.action) {
    case 'account': return (await tx.financeCashAccount.create({ data: {
      bookId, name: command.name, currency: command.opening.currency,
      opening: normalizeFinanceMoney(command.opening).amount, openedOn: cashDate(command.date),
    } })).id
    case 'supplier': return (await tx.financeCashSupplier.create({ data: { bookId, name: command.name, reference: command.reference } })).id
    case 'receipt': {
      const amount = entryAmount(command.money.currency, command.money.amount)
      if (amount.startsWith('-')) throw new FinanceCashError('invalid')
      if (command.supplierId && !await tx.financeCashSupplier.findFirst({ where: { id: command.supplierId, bookId },
        select: { id: true } })) throw new FinanceCashError('not_found')
      return (await tx.financeCashReceipt.create({ data: { bookId, label: command.label, supplierId: command.supplierId,
        currency: command.money.currency, amount, issuedOn: cashDate(command.date), filename: command.filename,
        mime: command.mime, original: Uint8Array.from(receiptBytes(command)) }, select: { id: true } })).id
    }
    case 'transfer': case 'entry': case 'schedule': return postToCashAccount(tx, bookId, command, key)
    case 'postScheduled': case 'stopSchedule': return changeCashSchedule(tx, bookId, command, dayString(new Date()))
    case 'import': return importLegacyBankLines(tx, bookId, command)
    case 'statementImport': return importBankSource(tx, bookId, actorId, command.source)
    case 'statementClose': case 'statementReopen': case 'statementCorrect': return changeBankStatement(tx, bookId, actorId, command)
    case 'match': return matchCashLine(tx, bookId, command)
    case 'preferences': return (await tx.financeCashBook.update({ where: { id: bookId }, data: { currency: command.currency } })).id
  }
}

const bankActions: ReadonlySet<FinanceCashCommand['action']> = new Set([
  'import', 'match', 'statementImport', 'statementClose', 'statementReopen', 'statementCorrect',
])

export async function saveFinanceCash(
  db: PrismaClient, actor: AuthorizedActionContext, key: string, command: FinanceCashCommand,
) {
  const action = bankActions.has(command.action) ? 'link' : 'create'
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action })
  const { organizationId, teamId, sponsorUserId: actorId } = access
  const inputHash = createHash('sha256').update(JSON.stringify(command)).digest('hex')
  try {
    return await db.$transaction(async tx => {
      // Also serializes the first write to an empty team's book.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-cash:' + organizationId + ':' + teamId},0))`
      await access.lockForCommit(tx)
      await access.consume(tx)
      const book = await tx.financeCashBook.upsert({ where: { organizationId_teamId: { organizationId, teamId } },
        update: {}, create: { organizationId, teamId }, select: { id: true } })
      const existing = await tx.financeCashMutation.findUnique({ where: { bookId_key: { bookId: book.id, key } } })
      if (existing && (existing.inputHash !== inputHash || existing.actorId !== actorId)) throw new FinanceCashError('conflict')
      const resultId = existing?.resultId ?? await apply(tx, book.id, command, key, actorId)
      if (!existing) await tx.financeCashMutation.create({
        data: { bookId: book.id, key, actorId, inputHash, resultId },
      })
      await access.consume(tx)
      return { key, resultId }
    }, { timeout: 30000 })
  } finally { await access.recheckDelivery(db) }
}

export async function readFinanceCash(db: PrismaClient, actor: AuthorizedActionContext, query: FinanceCashQuery) {
  const resourceType = 'finance_cash'
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType, action: 'view' })
  const { organizationId, teamId } = access
  const allowed = async (action: 'create' | 'link') => {
    try {
      const possible = await prepareFinanceNativeAccess(db, actor, { resourceType, action })
      await possible.recheckDelivery(db)
      return true
    } catch (error) {
      if (error instanceof FinanceNativeAccessError && (error.reason === 'policy_denied' || error.reason === 'approval_required')) return false
      throw error
    }
  }
  try {
    const [write, reconcile] = await Promise.all([allowed('create'), allowed('link')])
    return await db.$transaction(async tx => {
      const book = await tx.financeCashBook.findUnique({ where: { organizationId_teamId: { organizationId, teamId } } })
      const result = book ? await cashRows(tx, book.id, query) : { total: 0, rows: [] }
      return FinanceCashPageSchema.parse({ ...result, organizationId, teamId, area: query.area, read: true,
        write, reconcile, preferredCurrency: book?.currency ?? null, page: query.page })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  } finally { await access.recheckDelivery(db) }
}
