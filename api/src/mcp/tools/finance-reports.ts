import { FinanceNativeIdSchema } from '@nessie/schemas'
import { FinanceCashReportExportRequestSchema,
  FinanceCashReportQuerySchema } from '@nessie/schemas/finance-cash-reports'
import { FinanceNativeTransportFilterSchema } from '@nessie/schemas/finance-native-transport'
import { FinanceConversionRequestSchema, FinanceReportingQuerySchema,
  FinanceReportingRequestSchema } from '@nessie/schemas/finance-reporting'
import { z } from 'zod'

import { cashExportCsv } from '../../services/finance-cash-reports/csv.js'
import { cashExportDocument, freezeCashReport, readCashOverview, readCashReport,
  readFrozenCashReport } from '../../services/finance-cash-reports/service.js'
import { financeBookScope } from '../../services/finance-entities/scope.js'
import type { FinanceNativeRequirement } from '../../services/finance-native-access.js'
import { readFinanceReceivablesWindow } from '../../services/finance-native-read/schedule-window.js'
import { readCashReportPayables } from '../../services/finance-payables/service.js'
import { previewFinanceConversion, readFinanceReporting,
  saveFinanceReporting } from '../../services/finance-reporting/service.js'
import type { McpToolDefinition } from '../tool-context.js'
import { admitAtRelease, FINANCE_CASH_VIEW as view, financeTool, guardFinance } from './finance-access.js'

/** A report that lists invoices owed also needs the reader's current invoice, credit and settlement views. */
const receivables: FinanceNativeRequirement[] = [{ resourceType: 'finance_invoice', action: 'view' },
  { resourceType: 'finance_credit', action: 'view' }, { resourceType: 'finance_settlement', action: 'view' }]
const scheduleView: FinanceNativeRequirement[] = [
  { resourceType: 'finance_issuer', action: 'view' }, ...receivables, { resourceType: 'finance_forecast', action: 'view' },
]

const ReportReadModeSchema = z.enum(['report', 'download', 'receivables_schedule'])

export const financeReportTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_reporting_get', title: 'Read reporting settings, rates or preview FX', effect: 'read',
    description: 'Read the reporting currency, time zone, financial year and saved exchange rates (optional `query`), '
      + 'or pass `conversion` to convert an amount using the saved rate for a date.',
    inputSchema: {
      query: FinanceReportingQuerySchema.optional(),
      conversion: FinanceConversionRequestSchema.optional(),
    },
    scopes: ['finance_read'],
    run: (session, input) => {
      admitAtRelease(session, view)
      if (input.conversion !== undefined) {
        return previewFinanceConversion(session.context.prisma, session.actor,
          FinanceConversionRequestSchema.parse(input.conversion))
      }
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
    name: 'nessie_finance_report_get', title: 'Read a cash report, saved export or receivables schedule', effect: 'read',
    description: 'Read financial reports: `mode` report (default; pass `report` for period totals/movements or omit for today’s balances), '
      + 'download (read a saved export as CSV/JSON with `exportId` and `format`), or receivables_schedule (four weekly due-date buckets by `ledgerId`, optional `asOf` and `filter`).',
    inputSchema: {
      mode: ReportReadModeSchema.optional(),
      report: FinanceCashReportQuerySchema.optional(),
      exportId: z.string().uuid().optional(),
      format: z.enum(['csv', 'json']).optional(),
      ledgerId: FinanceNativeIdSchema.optional(),
      asOf: z.string().datetime().optional(),
      filter: FinanceNativeTransportFilterSchema.optional(),
    },
    scopes: ['finance_read'],
    run: async (session, input) => {
      const mode = ReportReadModeSchema.parse(input.mode ?? 'report')
      if (mode === 'download') {
        const format = z.enum(['csv', 'json']).parse(input.format)
        const snapshot = await guardFinance(session, view, async () => readFrozenCashReport(session.context.prisma,
          await financeBookScope(session.context.prisma, session.scope), session.actor,
          z.string().uuid().parse(input.exportId), session.beforeRelease))
        if (snapshot.receivables) admitAtRelease(session, receivables)
        return {
          filename: `cash-report-${snapshot.period.since}--${snapshot.period.until}.${format}`,
          mime: format === 'csv' ? 'text/csv' : 'application/json',
          content: format === 'csv' ? cashExportCsv(snapshot) : JSON.stringify(cashExportDocument(snapshot), null, 2),
        }
      }
      if (mode === 'receivables_schedule') {
        const start = (input.asOf as string | undefined) ?? new Date().toISOString()
        const ledgerId = FinanceNativeIdSchema.parse(input.ledgerId)
        return guardFinance(session, scheduleView,
          () => readFinanceReceivablesWindow(session.finance.native().readers, session.actor, {
            snapshot: { ledgerId, knownThrough: start, effectiveThrough: start },
            filter: FinanceNativeTransportFilterSchema.nullable().parse(input.filter ?? null),
          }, start))
      }
      return guardFinance<unknown>(session, view, async () => {
        const { prisma } = session.context
        const book = await financeBookScope(prisma, session.scope)
        if (!input.report) return readCashOverview(prisma, book)
        const { page, flow, sourceCurrency, ...period } = FinanceCashReportQuerySchema.parse(input.report)
        return readCashReport(prisma, session.actor, book, period, { page, flow, sourceCurrency })
      })
    },
  }),
  financeTool({
    name: 'nessie_finance_report_export', title: 'Save a report export', effect: 'write',
    description: 'Freeze the period’s report as an export in Finance. Read it with nessie_finance_report_get (mode download).',
    inputSchema: { key: z.string().uuid(), period: FinanceCashReportExportRequestSchema.shape.command },
    scopes: ['finance_read', 'finance_write'],
    run: (session, input) => {
      const { key, command } = FinanceCashReportExportRequestSchema.parse({ key: input.key, command: input.period })
      return freezeCashReport(session.context.prisma, session.actor, key, command, readCashReportPayables)
    },
  }),
]
