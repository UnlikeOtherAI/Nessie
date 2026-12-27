import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { cashBusinessDate } from '@nessie/schemas/finance-cash'
import type {
  FinanceCashExportPayable, FinanceCashExportSnapshot, FinanceReportPeriod,
} from '@nessie/schemas/finance-cash-reports'
import { cashAmount, cashCurrency, cashDate, dayString, FinanceCashError } from '../finance-cash/values.js'
import { financeBookKeyWhere, type FinanceBookKeyScope } from '../finance-entities/scope.js'
import {
  FinanceNativeAccessError, type PreparedFinanceNativeAccess, prepareFinanceNativeAccess,
} from '../finance-native-access.js'
import { financialReadResources } from '../finance-native-read/snapshot.js'
import { loadDocuments } from '../finance-native-read/documents.js'
import { readInvoiceBalance } from '../finance-native-read/balances.js'

type Scope = FinanceBookKeyScope
type Exclusion = FinanceCashExportSnapshot['excludedSections'][number]
export type ReadCashReportPayables = (
  tx: Prisma.TransactionClient, bookId: string, until: string,
) => Promise<FinanceCashExportPayable[]>

export async function prepareReceivableExport(db: PrismaClient, actor: AuthorizedActionContext) {
  const admissions: PreparedFinanceNativeAccess[] = []
  try {
    for (const resourceType of financialReadResources)
      admissions.push(await prepareFinanceNativeAccess(db, actor, { resourceType, action: 'view' }))
  } catch (error) {
    if (error instanceof FinanceNativeAccessError
      && (error.reason === 'policy_denied' || error.reason === 'approval_required')) return null
    throw error
  }
  return admissions
}

export function cashReportEffectiveThrough(until: string, reportingTimezone: string, savedAt: Date) {
  if (cashBusinessDate(savedAt, reportingTimezone) <= until) return savedAt.toISOString()
  const dayMs = 24 * 60 * 60 * 1000
  // Find the actual local day boundary, including DST transitions and fractional-hour offsets.
  let lower = cashDate(until).getTime()
  let upper = lower + 2 * dayMs
  while (upper - lower > 1) {
    const middle = Math.floor((lower + upper) / 2)
    if (cashBusinessDate(new Date(middle), reportingTimezone) <= until) lower = middle
    else upper = middle
  }
  return new Date(lower).toISOString()
}

export async function exportReceivables(tx: Prisma.TransactionClient, scope: Scope, until: string,
  reportingTimezone: string, savedAt: Date, admitted: boolean): Promise<{
    receivables: FinanceCashExportSnapshot['receivables']; excluded: Exclusion | null
  }> {
  const excluded = (reason: Exclusion['reason']) =>
    ({ receivables: null, excluded: { section: 'receivables', reason } } as const)
  if (!admitted) return excluded('not_admitted')
  const ledger = await tx.financeNativeLedger.findUnique({ where: financeBookKeyWhere(scope),
    select: { id: true, lastSequence: true } })
  if (!ledger) return excluded('no_native_ledger')
  const knownThrough = savedAt.toISOString()
  const effectiveThrough = cashReportEffectiveThrough(until, reportingTimezone, savedAt)
  const point = { organizationId: scope.organizationId, teamId: scope.teamId, ledgerId: ledger.id,
    throughSequence: ledger.lastSequence.toString(), knownThrough, effectiveThrough }
  const invoices: NonNullable<FinanceCashExportSnapshot['receivables']>['invoices'] = []
  let after: string | undefined
  const limit = 100
  const max = 1000
  for (;;) {
    const records = await loadDocuments(tx, point, { kind: 'invoice', limit, after })
    if (invoices.length + records.length > max) return excluded('population_limit')
    for (const record of records) {
      const { balance } = await readInvoiceBalance(tx, point, record.value.id)
      invoices.push({ id: record.value.id, number: record.value.number, issueDate: record.value.issueDate,
        dueDate: record.dueDate, currency: balance.gross.currency, gross: balance.gross.amount,
        payments: balance.activePayments.amount, credits: balance.activeCredits.amount,
        outstanding: balance.outstanding.amount })
    }
    if (records.length < limit) break
    after = records.at(-1)?.value.id
  }
  return { receivables: { ledgerId: ledger.id, knownThrough, effectiveThrough, invoices }, excluded: null }
}

export async function exportStatements(tx: Prisma.TransactionClient, bookId: string, period: FinanceReportPeriod) {
  const statements = await tx.financeCashStatement.findMany({
    where: { bookId, endOn: { gte: cashDate(period.since), lte: cashDate(period.until) } },
    select: { id: true, accountId: true, endOn: true, closingAmount: true, filename: true, contentHash: true,
      revision: true, closed: true, account: { select: { name: true, currency: true } } },
    orderBy: [{ endOn: 'asc' }, { id: 'asc' }], take: 10001,
  })
  if (statements.length > 10000) throw new FinanceCashError('invalid')
  return statements.map(({ id, account, accountId, endOn, closingAmount, filename, contentHash, revision, closed }) => {
    const currency = cashCurrency(account.currency)
    return { id, accountId, account: account.name, endDate: dayString(endOn), currency,
      closingAmount: cashAmount(currency, closingAmount), filename, contentHash, revision, closed }
  })
}
