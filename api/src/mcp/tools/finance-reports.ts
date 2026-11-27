import { FinanceCashReportExportRequestSchema,
  FinanceCashReportQuerySchema } from '@nessie/schemas/finance-cash-reports'
import { FinanceConversionRequestSchema, FinanceReportingQuerySchema,
  FinanceReportingRequestSchema } from '@nessie/schemas/finance-reporting'
import { z } from 'zod'

import { cashExportCsv } from '../../services/finance-cash-reports/csv.js'
import { cashExportDocument, freezeCashReport, readCashOverview, readCashReport,
  readFrozenCashReport } from '../../services/finance-cash-reports/service.js'
import type { FinanceNativeRequirement } from '../../services/finance-native-access.js'
import { readCashReportPayables } from '../../services/finance-payables/service.js'
import { previewFinanceConversion, readFinanceReporting,
  saveFinanceReporting } from '../../services/finance-reporting/service.js'
import type { McpToolDefinition } from '../tool-context.js'
import { admitAtRelease, FINANCE_CASH_VIEW as view, financeTool, guardFinance,
  PREPARATION } from './finance-access.js'

const download: FinanceNativeRequirement[] = [...view, { resourceType: 'finance_cash', action: 'create' }]
/** A report that lists invoices owed also needs the reader's current invoice, credit and settlement views. */
const receivables: FinanceNativeRequirement[] = [{ resourceType: 'finance_invoice', action: 'view' },
  { resourceType: 'finance_credit', action: 'view' }, { resourceType: 'finance_settlement', action: 'view' }]

export const financeReportTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_reporting_get', title: 'Read reporting settings and rates', effect: 'read',
    description: 'Read the reporting currency, time zone, financial year and saved exchange rates.',
    inputSchema: { query: FinanceReportingQuerySchema.optional() },
    scopes: ['finance_read'],
    run: (session, input) => {
      admitAtRelease(session, view)
      return readFinanceReporting(session.context.prisma, session.actor,
        FinanceReportingQuerySchema.parse(input.query ?? {}))
    },
  }),
  financeTool({
    name: 'nessie_finance_reporting_save', title: 'Save reporting settings or a rate', effect: 'write',
    description: 'Save the reporting settings, or one dated exchange rate that supersedes the named current rate. '
      + 'Use a new UUID `key` per change.',
    inputSchema: { key: z.string().uuid(), command: FinanceReportingRequestSchema.shape.command },
    scopes: ['finance_write'],
    run: (session, input) => {
      const { key, command } = FinanceReportingRequestSchema.parse({ key: input.key, command: input.command })
      return saveFinanceReporting(session.context.prisma, session.actor, key, command)
    },
  }),
  financeTool({
    name: 'nessie_finance_conversion_preview', title: 'Preview a currency conversion', effect: 'read',
    description: 'Convert an amount with the saved rate for a date, or learn that no rate is saved.',
    inputSchema: { conversion: FinanceConversionRequestSchema },
    scopes: ['finance_read'],
    run: (session, input) => {
      admitAtRelease(session, view)
      return previewFinanceConversion(session.context.prisma, session.actor,
        FinanceConversionRequestSchema.parse(input.conversion))
    },
  }),
  financeTool({
    name: 'nessie_finance_report_get', title: 'Read a cash report', effect: 'read',
    description: 'Read a period’s balances, incoming and outgoing totals by currency, reporting-currency totals and '
      + 'the movements behind them, with saved exports. Omit `report` for today’s balances only.',
    inputSchema: { report: FinanceCashReportQuerySchema.optional() },
    scopes: ['finance_read'],
    run: (session, input) => guardFinance<unknown>(session, view, () => {
      const { prisma } = session.context
      if (!input.report) return readCashOverview(prisma, session.scope)
      const { page, flow, sourceCurrency, ...period } = FinanceCashReportQuerySchema.parse(input.report)
      return readCashReport(prisma, session.actor, session.scope, period, { page, flow, sourceCurrency })
    }),
  }),
  financeTool({
    name: 'nessie_finance_report_export', title: 'Save a report export', effect: 'write',
    description: 'Freeze the period’s report as an export in Finance. Read it with nessie_finance_report_download.',
    inputSchema: { key: z.string().uuid(), period: FinanceCashReportExportRequestSchema.shape.command },
    scopes: ['finance_read', 'finance_write'],
    run: (session, input) => {
      const { key, command } = FinanceCashReportExportRequestSchema.parse({ key: input.key, command: input.period })
      return freezeCashReport(session.context.prisma, session.actor, key, command, readCashReportPayables)
    },
  }),
  financeTool({
    name: 'nessie_finance_report_download', title: 'Read a saved report export', effect: 'read',
    description: 'Read one of your saved report exports as CSV or JSON. Needs the preparation permission, as '
      + 'downloading it in Finance does.',
    inputSchema: { exportId: z.string().uuid(), format: z.enum(['csv', 'json']) },
    scopes: ['finance_read', 'finance_write'],
    run: async (session, input) => {
      const format = input.format as 'csv' | 'json'
      const snapshot = await guardFinance(session, download, () => readFrozenCashReport(session.context.prisma,
        session.scope, session.actor, input.exportId as string), PREPARATION)
      if (snapshot.receivables) admitAtRelease(session, receivables)
      return {
        filename: `cash-report-${snapshot.period.since}--${snapshot.period.until}.${format}`,
        mime: format === 'csv' ? 'text/csv' : 'application/json',
        content: format === 'csv' ? cashExportCsv(snapshot) : JSON.stringify(cashExportDocument(snapshot), null, 2),
      }
    },
  }),
]
