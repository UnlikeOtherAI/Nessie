import { FinanceCashResultSchema } from '@nessie/schemas/finance-cash'
import {
  accountantMonth, accountantPackageFilename, effectiveAccountantModels, FinanceCashHomeSchema,
  FinanceCashOverviewSchema, FinanceCashReportPageSchema, MonthEndChecklistSchema,
  type AccountantPackageModel, type FinanceReportPeriod,
} from '@nessie/schemas/finance-cash-reports'
import type { ApiClient } from '@nessie/client-core'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../lib/team-content-context'
import { readExportBytes, saveDownloadBlob } from '../../lib/uploads'
import { buildQueryString, withQueryParams } from '../../lib/url'
import { financeBookPath } from '../finance-entities/book-scope'
import { useScopedFinanceRead } from '../finance-shared/read'

const base = '/api/v1/finance/cash/reports'

export const useCashHome = (enabled: boolean) => useScopedFinanceRead(
  ['cash', 'home'], base + '/home', FinanceCashHomeSchema, { enabled, scopeError: 'Cash home scope mismatch' },
)

export const useCashOverview = () => useScopedFinanceRead(
  ['cash', 'overview'], base + '/overview', FinanceCashOverviewSchema, { scopeError: 'Cash overview scope' },
)

export function useCashReport(period: FinanceReportPeriod, page: number, filters: Record<string, string>) {
  const qs = buildQueryString({ ...period, ...filters, page })
  return useScopedFinanceRead(['cash', 'period-report', qs], `${base}?${qs}`, FinanceCashReportPageSchema, {
    scopeError: 'Cash report scope',
    verify: result => result.page === page && result.period.since === period.since
      && result.period.until === period.until && result.period.currency === period.currency,
  })
}

export const freezeCashReport = (api: ApiClient, period: FinanceReportPeriod, canUse: () => boolean) =>
  runInAdmittedTeamContent(readTeamContentContext(), async () => {
    if (!canUse()) throw new Error('Report unavailable')
    const key = crypto.randomUUID()
    const result = FinanceCashResultSchema.parse(await api.post(base + '/exports', { key, command: period }))
    if (result.key !== key) throw new Error('Report unavailable')
    return result
  })

export async function downloadCashReport(
  id: string, format: 'csv' | 'json', period: FinanceReportPeriod, token: string | null, canUse: () => boolean,
  entityId: string | null,
) {
  const context = readTeamContentContext()
  await runInAdmittedTeamContent(context, async () => {
    if (!canUse()) throw new Error('Report unavailable')
    const bytes = Uint8Array.from(await readExportBytes(
      financeBookPath(`${base}/exports/${encodeURIComponent(id)}/${format}`, entityId), token, 32 * 1024 * 1024, context,
    ))
    await saveDownloadBlob(new Blob([bytes], { type: format === 'csv' ? 'text/csv' : 'application/json' }),
      `cash-report-${period.since}--${period.until}.${format}`, context)
  })
}

/**
 * The package to download for a month: the one that was chosen, or the internal one when that country
 * has no package for this month, so changing the month never hides the download.
 */
export const accountantModelFor = (month: string, chosen: string) => {
  const models = effectiveAccountantModels(month)
  return models.find(model => model.id === chosen) ?? models.find(model => !model.country)
}

export const monthlyPackageDownload = (model: AccountantPackageModel, month: string, payroll: boolean) => ({
  path: withQueryParams(`${base}/accountant-packages/${encodeURIComponent(model.id)}/${encodeURIComponent(month)}`, {
    payroll: payroll ? 'include' : undefined,
  }),
  filename: accountantPackageFilename(model, month),
})

export const useMonthEndChecklist = (month: string) => useScopedFinanceRead(
  ['cash', 'month-end', month],
  `${base}/month-end/${encodeURIComponent(month)}`,
  MonthEndChecklistSchema,
  {
    enabled: accountantMonth.safeParse(month).success,
    scopeError: 'Month end scope',
    verify: result => result.month === month,
  },
)
