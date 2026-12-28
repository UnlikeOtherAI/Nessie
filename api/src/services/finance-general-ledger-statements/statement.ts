import type { Prisma } from '@prisma/client'
import type { GeneralLedgerReport } from '@nessie/schemas/finance-general-ledger'
import {
  FinanceLedgerActivitySchema, FinanceLedgerStatementSchema,
  type FinanceLedgerActivityQuery, type FinanceLedgerStatement, type FinanceLedgerStatementQuery,
} from '@nessie/schemas/finance-general-ledger-statements'
import { cashAmount, cashDate, dayString, FinanceCashError } from '../finance-cash/values.js'
import { GeneralLedgerError } from '../finance-general-ledger/errors.js'
import { readGeneralLedgerReport } from '../finance-general-ledger/report.js'
import { decimalUnits, getFinanceCurrencyPrecision } from '../finance-money/exact.js'
import { financeBookKeyWhere, resolveFinanceBookScope, type FinanceTenantScope } from '../finance-entities/scope.js'

export type LedgerStatementScope = FinanceTenantScope

export async function readFinanceLedgerActivity(tx: Prisma.TransactionClient, scope: LedgerStatementScope,
  accountId: string, query: FinanceLedgerActivityQuery) {
  const { from, until, bookId, throughSequence, page, mode } = query
  const pageSize = 25
  const report = await readFinanceLedgerStatement(tx, scope, query)
  const account = report?.accounts.find(item => item.id === accountId)
  if (!report || !account) throw new FinanceCashError('not_found')
  const effectiveOn = mode === 'prior' ? { lt: cashDate(from) }
    : { lte: cashDate(until), ...(mode === 'period' && { gte: cashDate(from) }) }
  const lines = await tx.financeGeneralLedgerLine.findMany({
    where: { bookId, accountId: account.id,
      operation: { sequence: { lte: BigInt(throughSequence) }, effectiveOn } },
    orderBy: [{ operation: { sequence: 'desc' } }, { position: 'asc' }],
    skip: (page - 1) * pageSize, take: pageSize + 1,
    select: { position: true, side: true, amount: true,
      operation: { select: { id: true, memo: true, sequence: true, effectiveOn: true, reversesId: true } } },
  })
  return FinanceLedgerActivitySchema.parse({
    organizationId: scope.organizationId, teamId: scope.teamId,
    bookId, throughSequence, from, until, currency: report.currency, account, mode, page,
    hasNext: lines.length > pageSize,
    entries: lines.slice(0, pageSize).map(({ position, side, amount, operation }) => ({
      id: operation.id + ':' + position, side, amount: cashAmount(report.currency, amount),
      journalId: operation.id, memo: operation.memo ?? '',
      sequence: operation.sequence.toString(), date: dayString(operation.effectiveOn!),
      reversesId: operation.reversesId,
    })),
  })
}

/** Statement totals can exceed the bound for a single journal line. */
function fixed(units: bigint, scale: number) {
  const negative = units < 0n
  const digits = (negative ? -units : units).toString().padStart(scale + 1, '0')
  const unsigned = scale ? digits.slice(0, -scale) + '.' + digits.slice(-scale) : digits
  return negative ? '-' + unsigned : unsigned
}

/** Pure accounting-equation verification and statement derivation from a GeneralLedgerReport. */
export function buildFinanceLedgerStatement(report: GeneralLedgerReport): FinanceLedgerStatement {
  const scale = getFinanceCurrencyPrecision(report.currency)
  const units = (value: string) => decimalUnits(value, scale)
  const money = (value: bigint) => fixed(value, scale)
  let trialDebit = 0n
  let trialCredit = 0n
  const accounts = report.accounts.map(account => {
    const balance = units(account.debit) - units(account.credit)
    const movement = units(account.periodDebit) - units(account.periodCredit)
    const sign = account.kind === 'asset' || account.kind === 'expense' ? 1n : -1n
    const debit = balance > 0n ? balance : 0n
    const credit = balance < 0n ? -balance : 0n
    trialDebit += debit
    trialCredit += credit
    return { ...account, closingDebit: money(debit), closingCredit: money(credit),
      closingAmount: money(sign * balance), periodAmount: money(sign * movement),
      priorAmount: money(sign * (balance - movement)) }
  })
  const balanceSheet = report.balanceSheet
  const liabilitiesAndEquity = units(balanceSheet.liabilities) + units(balanceSheet.equity)
    + units(balanceSheet.priorEarnings) + units(balanceSheet.periodEarnings)
  if (trialDebit !== trialCredit || trialDebit !== units(report.trialBalance.debit)
    || trialCredit !== units(report.trialBalance.credit) || units(balanceSheet.assets) !== liabilitiesAndEquity
    || units(report.profitAndLoss.net) !== units(balanceSheet.periodEarnings))
    throw new Error('Unbalanced general ledger statement')
  return FinanceLedgerStatementSchema.parse({
    ...report, version: 1, accounts,
    balanceSheet: { ...balanceSheet, liabilitiesAndEquity: money(liabilitiesAndEquity) },
  })
}

export async function readFinanceLedgerStatement(tx: Prisma.TransactionClient, scope: LedgerStatementScope,
  input: FinanceLedgerStatementQuery) {
  if (input.bookId && !await tx.financeGeneralLedgerBook.findUnique({
    where: { id: input.bookId, ...financeBookKeyWhere(await resolveFinanceBookScope(tx, scope)) }, select: { id: true },
  })) throw new FinanceCashError('not_found')
  const report = await readGeneralLedgerReport(tx, scope, input).catch(error => {
    if (error instanceof GeneralLedgerError && error.reason === 'invalid') throw new FinanceCashError('not_found')
    throw error
  })
  if (!report) return null
  if (input.throughSequence !== undefined && input.throughSequence !== report.throughSequence)
    throw new FinanceCashError('not_found')
  return buildFinanceLedgerStatement(report)
}
