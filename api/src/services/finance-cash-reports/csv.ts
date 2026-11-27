import type { FinanceCashExportSnapshot } from '@nessie/schemas/finance-cash-reports'
import { cashExportDocument } from './service.js'

/** Neutralize spreadsheet expressions in untrusted labels, preserving typed numeric values. */
export const cashCsvText = (value: string) =>
  /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/u.test(value) ? "'" + value : value
const cell = (value: string) => '"' + value.replace(/"/g, '""') + '"'

export function cashExportCsv(snapshot: FinanceCashExportSnapshot) {
  const report = cashExportDocument(snapshot)
  const legacyKeys = ['record', 'date', 'currency', 'account', 'description', 'amount', 'receipts', 'payments', 'net',
    'flow', 'report_amount', 'rate', 'rate_source', 'rate_revision', 'exclusion', 'exclusion_reason', 'due_date',
    'outstanding', 'credits',
    'document_revision', 'content_hash', 'status', 'source', 'account_source', 'receipt_source', 'original_source'] as const
  const keys = snapshot.version === 2 ? [...legacyKeys, 'voided_on', 'rate_date'] as const : legacyKeys
  const rows: Partial<Record<typeof keys[number], string>>[] = [
    { record: 'period_start', date: report.period.since },
    { record: 'period_end', date: report.period.until },
    { record: 'saved_at', date: report.savedAt },
    ...(snapshot.version === 2 ? [
      { record: 'snapshot_version', description: String(snapshot.version) },
      { record: 'team_id', description: snapshot.teamId },
      { record: 'reporting_timezone', description: snapshot.reportingTimezone },
    ] : []),
    ...report.excludedSections.map(({ section, reason }) =>
      ({ record: 'excluded_section', exclusion: section, exclusion_reason: reason })),
    ...(snapshot.version === 2 ? snapshot.periodOpeningBalances.map(entry =>
      ({ record: 'period_opening_balance', date: report.period.since, ...entry })) : []),
    ...report.balances.map(entry =>
      ({ record: 'cash_balance', ...(snapshot.version === 2 && { date: report.period.until }), ...entry })),
    ...report.totals.map(({ incoming, outgoing, ...row }) =>
      ({ record: 'period_total', ...row, receipts: incoming, payments: outgoing })),
    ...(report.reporting ? [{ record: 'reporting_total', currency: report.reporting.currency,
      receipts: report.reporting.incoming, payments: report.reporting.outgoing, net: report.reporting.net }] : []),
    ...report.accounts.flatMap(account => [
      ...('periodOpening' in account ? [{ record: 'account_period_opening', date: report.period.since,
        currency: account.currency, account: cashCsvText(account.name), amount: account.periodOpening,
        source: account.source }] : []),
      ...(!('periodOpening' in account) || account.openedOn >= report.period.since ? [{
        record: 'account_opening', date: account.openedOn, currency: account.currency,
        account: cashCsvText(account.name), amount: account.opening, source: account.source,
      }] : []),
      { record: 'account_balance', date: report.period.until, currency: account.currency,
        account: cashCsvText(account.name), amount: account.balance, source: account.source },
    ]),
    ...(report.receivables ? [
      { record: 'receivables_known_through', date: report.receivables.knownThrough },
      { record: 'receivables_effective_through', date: report.receivables.effectiveThrough },
      ...report.receivables.invoices.map(invoice => ({
        record: 'receivable', date: invoice.issueDate, due_date: invoice.dueDate ?? '', currency: invoice.currency,
        description: cashCsvText(invoice.number), amount: invoice.gross,
        payments: invoice.payments, credits: invoice.credits,
        outstanding: invoice.outstanding, source: invoice.source,
      })),
    ] : []),
    ...(report.payables ?? []).map(bill => ({
      record: 'supplier_bill', date: bill.issuedOn, due_date: bill.dueDate, currency: bill.currency, amount: bill.amount,
      account: cashCsvText(bill.supplierName), description: cashCsvText(bill.reference), outstanding: bill.outstanding,
      source: bill.source, receipt_source: bill.receiptSource ?? '',
      voided_on: bill.voidedOn ?? '',
    })),
    ...report.statements.map(statement => ({
      record: 'bank_statement', date: statement.endDate, currency: statement.currency, amount: statement.closingAmount,
      account: cashCsvText(statement.account), description: cashCsvText(statement.filename ?? ''),
      document_revision: String(statement.revision), content_hash: statement.contentHash,
      status: statement.closed ? 'closed' : 'open',
      source: statement.source, account_source: '/finance/live/cash/accounts/' + statement.accountId,
      original_source: statement.originalSource ?? '',
    })),
    ...report.sources.map(row => ({
      record: 'cash_entry', date: row.date, currency: row.currency, account: cashCsvText(row.account),
      description: cashCsvText(row.description), amount: row.amount, flow: row.flow, report_amount: row.reportAmount ?? '',
      rate: row.rate?.rate ?? '', rate_source: cashCsvText(row.rate?.source ?? ''),
      rate_date: row.rate?.date ?? '',
      rate_revision: String(row.rate?.revision ?? ''), exclusion: row.exclusion ?? '',
      source: row.source, account_source: row.accountSource, receipt_source: row.receiptSource ?? '',
      original_source: row.originalSource ?? '',
    })),
  ]
  const content = [keys.join(','), ...rows.map(row => keys.map(key => cell(row[key] ?? '')).join(','))].join('\r\n') + '\r\n'
  return snapshot.version === 2 ? '\ufeff' + content : content
}
