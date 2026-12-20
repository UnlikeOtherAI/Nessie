import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FINANCE_EXCHANGE_RATE_PAGE_SIZE, FinanceReportingPageSchema, type FinanceConversionRequest,
  type FinanceReportingCommand, type FinanceReportingQuery } from '@nessie/schemas/finance-reporting'
import { FinanceCurrencySchema } from '@nessie/schemas/finance-money'
import { isFinanceNativePermissionRefusal, prepareFinanceNativeAccess } from '../finance-native-access.js'
import { FinanceCashError, cashDate } from '../finance-cash/values.js'
import { recordCashMutation } from '../finance-cash/mutation-record.js'
import { exchangeRateRecord, financeRateBook, loadFinanceRateBook } from './exchange.js'
import { DEFAULT_FINANCE_ENTITY_KEY, financeBookKeyWhere } from '../finance-entities/scope.js'

const resourceType = 'finance_cash'

export async function readFinanceReporting(db: PrismaClient, actor: AuthorizedActionContext,
  query: FinanceReportingQuery, rateId?: string) {
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType, action: 'view' })
  const { organizationId, teamId } = access
  const mayEdit = async () => {
    try {
      const edit = await prepareFinanceNativeAccess(db, actor, { resourceType, action: 'create' },
        undefined, { pairedPreparation: true })
      await edit.recheckDelivery(db)
      return true
    } catch (error) {
      if (isFinanceNativePermissionRefusal(error)) return false
      throw error
    }
  }
  try {
    const canEdit = await mayEdit()
    return await db.$transaction(async tx => {
      const book = await tx.financeCashBook.findUnique({ where: financeBookKeyWhere({ organizationId, teamId }) })
      const where = { bookId: book?.id, id: rateId, fromCurrency: query.from, toCurrency: query.to,
        effectiveOn: query.date ? cashDate(query.date) : undefined }
      const [total, rows] = book ? await Promise.all([tx.financeExchangeRate.count({ where }),
        tx.financeExchangeRate.findMany({ where, include: { supersededBy: { select: { id: true } } },
          orderBy: [{ effectiveOn: 'desc' }, { fromCurrency: 'asc' }, { toCurrency: 'asc' }, { revision: 'desc' }],
          skip: (query.page - 1) * FINANCE_EXCHANGE_RATE_PAGE_SIZE, take: FINANCE_EXCHANGE_RATE_PAGE_SIZE })])
        : [0, []] as const
      return FinanceReportingPageSchema.parse({ organizationId, teamId, canEdit, page: query.page, total,
        settingsRevision: book?.preferencesRevision ?? 0,
        settings: { currency: book?.currency == null ? null : FinanceCurrencySchema.parse(book.currency),
          timezone: book?.reportingTimezone ?? 'UTC', yearStartMonth: book?.financialYearMonth ?? 1,
          yearStartDay: book?.financialYearDay ?? 1 },
        rates: rows.map(row => ({ record: exchangeRateRecord(row), current: row.supersededBy.length === 0 })) })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  } finally { await access.recheckDelivery(db) }
}

export async function previewFinanceConversion(db: PrismaClient, actor: AuthorizedActionContext,
  input: FinanceConversionRequest) {
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType, action: 'view' })
  const { organizationId, teamId } = access
  try {
    return await db.$transaction(async tx => {
      const book = await tx.financeCashBook.findUnique({ where: financeBookKeyWhere({ organizationId, teamId }),
        select: { id: true } })
      const rates = book && input.money.currency !== input.to
        ? await loadFinanceRateBook(tx, book.id, input.date, input.date)
        : financeRateBook([])
      return { organizationId, teamId, conversion: rates.convert(input.money, input.to, input.date) }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  } finally { await access.recheckDelivery(db) }
}

async function applyReportingCommand(tx: Prisma.TransactionClient,
  book: { id: string; preferencesRevision: number }, command: FinanceReportingCommand) {
  if (command.action === 'settings') {
    if (book.preferencesRevision !== command.expectedRevision) throw new FinanceCashError('conflict')
    const { currency, timezone, yearStartMonth, yearStartDay } = command.settings
    await tx.financeCashBook.update({ where: { id: book.id }, data: { currency, reportingTimezone: timezone,
      financialYearMonth: yearStartMonth, financialYearDay: yearStartDay, preferencesRevision: { increment: 1 } } })
    return book.id
  }
  const pair = { bookId: book.id, fromCurrency: command.from, toCurrency: command.to,
    effectiveOn: cashDate(command.date) }
  const prior = await tx.financeExchangeRate.findFirst({ where: { ...pair, supersededBy: { none: {} } },
    select: { id: true, revision: true } })
  if ((prior?.id ?? null) !== command.expectedRateId) throw new FinanceCashError('conflict')
  const row = await tx.financeExchangeRate.create({ data: { ...pair, rate: command.rate, source: command.source,
    revision: (prior?.revision ?? 0) + 1, supersedesId: prior?.id }, select: { id: true } })
  return row.id
}

export async function saveFinanceReporting(db: PrismaClient, actor: AuthorizedActionContext,
  key: string, command: FinanceReportingCommand) {
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType, action: 'create' },
    undefined, { pairedPreparation: true })
  const { organizationId, teamId, sponsorUserId: actorId } = access
  const inputHash = createHash('sha256').update('finance-reporting:').update(JSON.stringify(command)).digest('hex')
  try {
    return await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-cash:' + organizationId + ':' + teamId},0))`
      await access.lockForCommit(tx)
      await access.consume(tx)
      const book = await tx.financeCashBook.upsert({ where: financeBookKeyWhere({ organizationId, teamId }),
        update: {}, create: { organizationId, teamId, entityKey: DEFAULT_FINANCE_ENTITY_KEY },
        select: { id: true, preferencesRevision: true } })
      const receipt = await tx.financeCashMutation.findUnique({ where: { bookId_key: { bookId: book.id, key } } })
      if (receipt && (receipt.inputHash !== inputHash || receipt.actorId !== actorId)) throw new FinanceCashError('conflict')
      const resultId = receipt?.resultId ?? await applyReportingCommand(tx, book, command)
      if (!receipt) {
        await recordCashMutation(tx, { bookId: book.id, key, actorId, inputHash, resultId },
          'reporting.' + command.action, { kind: command.action === 'settings' ? 'settings' : 'rate', id: resultId })
      }
      await access.consume(tx)
      return { key, resultId }
    }, { timeout: 30000 })
  } finally { await access.recheckDelivery(db) }
}
