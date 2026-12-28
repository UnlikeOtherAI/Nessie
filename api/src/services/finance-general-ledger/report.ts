import type { Prisma } from '@prisma/client'
import { FINANCE_CURRENCY_PRECISION, FinanceCurrencySchema } from '@nessie/schemas/finance-money'
import {
  GeneralLedgerReportSchema, type GeneralLedgerReport, type GeneralLedgerReportQuery,
} from '@nessie/schemas/finance-general-ledger'
import { GeneralLedgerError } from './errors.js'
import {
  financeBookKeyWhere,
  resolveFinanceEntityKey,
  type FinanceTenantScope,
} from '../finance-entities/scope.js'

export type GeneralLedgerScope = FinanceTenantScope
export type GeneralLedgerAccountTotals = {
  kind: GeneralLedgerReport['accounts'][number]['kind']
  debit: bigint
  credit: bigint
  periodDebit: bigint
  periodCredit: bigint
}
const add = (values: bigint[]) => values.reduce((sum, value) => sum + value, 0n)

export function formatLedgerMinorUnits(value: bigint, precision: number): string {
  if (!precision) return value.toString()
  const digits = (value < 0n ? -value : value).toString().padStart(precision + 1, '0')
  return (value < 0n ? '-' : '') + digits.slice(0, -precision) + '.' + digits.slice(-precision)
}

/** Pure double-entry summary from exact minor-unit account totals. */
export function summarizeGeneralLedgerBalances(
  accounts: readonly GeneralLedgerAccountTotals[],
  precision: number,
): Pick<GeneralLedgerReport, 'trialBalance' | 'profitAndLoss' | 'balanceSheet'> {
  const format = (value: bigint) => formatLedgerMinorUnits(value, precision)
  const byKind = (kind: GeneralLedgerAccountTotals['kind'], period = false) => add(accounts
    .filter(account => account.kind === kind)
    .map(({ debit, credit, periodDebit, periodCredit }) =>
      period ? periodDebit - periodCredit : debit - credit))
  const income = -byKind('income', true)
  const expense = byKind('expense', true)
  const earnings = income - expense
  const priorEarnings = -byKind('income') - byKind('expense') - earnings
  const closing = accounts.map(({ debit, credit }) => debit - credit)
  const debit = add(closing.filter(amount => amount > 0n))
  const credit = -add(closing.filter(amount => amount < 0n))
  return {
    trialBalance: { debit: format(debit), credit: format(credit) },
    profitAndLoss: { income: format(income), expense: format(expense), net: format(earnings) },
    balanceSheet: {
      assets: format(byKind('asset')),
      liabilities: format(-byKind('liability')),
      equity: format(-byKind('equity')),
      priorEarnings: format(priorEarnings),
      periodEarnings: format(earnings),
    },
  }
}

/** Run inside the caller's authorized, selected-team repeatable-read transaction. */
export async function readGeneralLedgerReport(tx: Prisma.TransactionClient, scope: GeneralLedgerScope,
  { from, until, throughSequence }: GeneralLedgerReportQuery): Promise<GeneralLedgerReport | null> {
  const resolved = await resolveFinanceEntityKey(tx, scope, scope.entityId ?? scope.entityKey)
  const book = await tx.financeGeneralLedgerBook.findUnique({
    where: financeBookKeyWhere({
      organizationId: scope.organizationId, teamId: scope.teamId, entityKey: resolved.entityKey,
    }),
  })
  if (!book) return null
  const latest = await tx.financeGeneralLedgerOperation.findFirst({
    where: { bookId: book.id }, orderBy: { sequence: 'desc' }, select: { sequence: true },
  })
  const sequence = throughSequence === undefined ? latest?.sequence : BigInt(throughSequence)
  if (!latest || !sequence || sequence > latest.sequence || from > until) throw new GeneralLedgerError('invalid')
  const currency = FinanceCurrencySchema.parse(book.currency)
  const precision = FINANCE_CURRENCY_PRECISION[currency]
  const minor = (value: Prisma.Decimal) => BigInt(value.toFixed(precision).replace('.', ''))
  const accounts = await tx.$queryRaw<Array<{ id: string; code: string; name: string;
    kind: GeneralLedgerReport['accounts'][number]['kind']; debit: Prisma.Decimal; credit: Prisma.Decimal;
    periodDebit: Prisma.Decimal; periodCredit: Prisma.Decimal }>>`
    WITH totals AS (
      SELECT l.account_id,
        coalesce(sum(l.amount) FILTER (WHERE l.side = 'debit'), 0) AS debit,
        coalesce(sum(l.amount) FILTER (WHERE l.side = 'credit'), 0) AS credit,
        coalesce(sum(l.amount) FILTER (WHERE l.side = 'debit' AND o.effective_on >= ${from}::date), 0) AS period_debit,
        coalesce(sum(l.amount) FILTER (WHERE l.side = 'credit' AND o.effective_on >= ${from}::date), 0) AS period_credit
      FROM finance_gl_lines l
      JOIN finance_gl_operations o ON o.book_id = l.book_id AND o.id = l.operation_id
      WHERE l.book_id = ${book.id}::uuid AND o.sequence <= ${sequence} AND o.effective_on <= ${until}::date
      GROUP BY l.account_id
    )
    SELECT a.id, a.code, a.name, a.kind, coalesce(t.debit, 0) AS debit, coalesce(t.credit, 0) AS credit,
      coalesce(t.period_debit, 0) AS "periodDebit", coalesce(t.period_credit, 0) AS "periodCredit"
    FROM finance_gl_accounts a
    JOIN finance_gl_operations o ON o.book_id = a.book_id AND o.id = a.id
    LEFT JOIN totals t ON t.account_id = a.id
    WHERE a.book_id = ${book.id}::uuid AND o.sequence <= ${sequence}
    ORDER BY a.code, a.id`
  const summary = summarizeGeneralLedgerBalances(accounts.map(row => ({
    kind: row.kind,
    debit: minor(row.debit),
    credit: minor(row.credit),
    periodDebit: minor(row.periodDebit),
    periodCredit: minor(row.periodCredit),
  })), precision)
  return GeneralLedgerReportSchema.parse({
    organizationId: scope.organizationId, teamId: scope.teamId,
    bookId: book.id, currency, coverage: 'posted_journals', from, until, throughSequence: sequence.toString(),
    accounts: accounts.map(row => ({ ...row, debit: row.debit.toFixed(precision), credit: row.credit.toFixed(precision),
      periodDebit: row.periodDebit.toFixed(precision), periodCredit: row.periodCredit.toFixed(precision) })),
    ...summary,
  })
}
