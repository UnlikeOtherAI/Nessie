import { FinanceCashOverviewSchema, FinanceCashReportPageSchema,
  type FinanceReportPeriod } from '@nessie/schemas/finance-cash-reports'
import type { ApiClient } from '@nessie/client-core'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../lib/team-content-context'
import { readExportBytes, saveDownloadBlob } from '../../lib/uploads'
import { submitCashOperation } from '../finance-cash/api'

const base = '/api/finance/cash/reports'
export function useCashOverview() {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  return useFinancePageRead(['cash', 'overview'], async () => {
    const result = FinanceCashOverviewSchema.parse(await api.get(base + '/overview'))
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId)
      throw new Error('Cash overview scope')
    return result
  }, true)
}

export function useCashReport(period: FinanceReportPeriod, page: number, filters: Record<string, string>) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  const params = new URLSearchParams({ ...period, ...filters, page: String(page) }).toString()
  return useFinancePageRead(['cash', 'period-report', params], async () => {
    const result = FinanceCashReportPageSchema.parse(await api.get(base + '?' + params))
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId || result.page !== page
      || result.period.since !== period.since || result.period.until !== period.until
      || result.period.currency !== period.currency)
      throw new Error('Cash report scope')
    return result
  }, true)
}
export const freezeCashReport = (api: ApiClient, period: FinanceReportPeriod, canUse: () => boolean) =>
  submitCashOperation(api, base + '/exports', 'report-export', period, canUse)

export async function downloadCashReport(id: string, format: 'csv' | 'json', period: FinanceReportPeriod,
  token: string | null, canUse: () => boolean) {
  const context = readTeamContentContext()
  await runInAdmittedTeamContent(context, async () => {
    if (!canUse()) throw new Error('Report unavailable')
    const bytes = Uint8Array.from(await readExportBytes(base + '/exports/' + encodeURIComponent(id) + '/' + format,
      token, 32 * 1024 * 1024, context))
    if (!canUse()) throw new Error('Report unavailable')
    await saveDownloadBlob(new Blob([bytes], { type: format === 'csv' ? 'text/csv' : 'application/json' }),
      'cash-report-' + period.since + '--' + period.until + '.' + format, context)
  })
}
