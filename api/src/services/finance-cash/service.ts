import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceCashPageSchema, type FinanceCashCommand, type FinanceCashQuery } from '@nessie/schemas/finance-cash'
import { FinanceNativeAccessError, prepareFinanceNativeAccess } from '../finance-native-access.js'
import { normalizeFinanceMoney } from '../finance-money/index.js'
import { cashRows } from './read.js'
import { changeCashSchedule, matchCashLine, postToCashAccount } from './posting.js'
import { applyCashReceipt, postLegacyReceipt } from './receipts.js'
import { cashDate, dayString, FinanceCashError } from './values.js'

async function apply(tx: Prisma.TransactionClient, bookId: string, command: FinanceCashCommand, key: string) {
  switch (command.action) {
    case 'account': return (await tx.financeCashAccount.create({ data: {
      bookId, name: command.name, currency: command.opening.currency,
      opening: normalizeFinanceMoney(command.opening).amount, openedOn: cashDate(command.date),
    } })).id
    case 'supplier': return (await tx.financeCashSupplier.create({
      data: { bookId, name: command.name, reference: command.reference },
    })).id
    case 'receipt': case 'editReceipt': case 'postReceipt': case 'voidReceipt':
      return applyCashReceipt(tx, bookId, command, key)
    case 'entry':
      if (command.receiptId) return postLegacyReceipt(tx, bookId, command.receiptId, command)
      return postToCashAccount(tx, bookId, command, key)
    case 'transfer': case 'import': case 'schedule': return postToCashAccount(tx, bookId, command, key)
    case 'postScheduled': case 'stopSchedule': return changeCashSchedule(tx, bookId, command, dayString(new Date()))
    case 'match': return matchCashLine(tx, bookId, command)
    case 'preferences': return (await tx.financeCashBook.update({
      where: { id: bookId }, data: { currency: command.currency },
    })).id
  }
}

export async function saveFinanceCash(db: PrismaClient, actor: AuthorizedActionContext,
  key: string, command: FinanceCashCommand) {
  const action = command.action === 'import' || command.action === 'match' ? 'link' : 'create'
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
      const resultId = existing?.resultId ?? await apply(tx, book.id, command, key)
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
  try {
    const [write, reconcile] = await Promise.all([
      canUseFinanceCashAction(db, actor, 'create'), canUseFinanceCashAction(db, actor, 'link'),
    ])
    return await db.$transaction(async tx => {
      const book = await tx.financeCashBook.findUnique({ where: { organizationId_teamId: { organizationId, teamId } } })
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
