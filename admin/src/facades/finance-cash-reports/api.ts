import { FinanceCashResultSchema } from '@nessie/schemas/finance-cash'
import { accountantMonth, MonthEndChecklistSchema, accountantPackageFilename,
  type AccountantPackageModel, FinanceCashHomeSchema, FinanceCashOverviewSchema, FinanceCashReportPageSchema,
  type FinanceReportPeriod } from '@nessie/schemas/finance-cash-reports'
import type { ApiClient } from '@nessie/client-core'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../lib/team-content-context'
import { readExportBytes, saveDownloadBlob } from '../../lib/uploads'

const base = '/api/finance/cash/reports'
export function useCashHome(enabled: boolean) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  return useFinancePageRead(['cash', 'home'], async () => {
    const result = FinanceCashHomeSchema.parse(await api.get(base + '/home'))
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId)
      throw new Error('Cash home scope mismatch')
    return result
  }, enabled)
}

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
/**
 * Every freeze saves the records as they stand now. A retry key kept on the device would hand back an earlier
 * snapshot after the records changed, so a lost response is followed by a new snapshot instead.
 */
export const freezeCashReport = (api: ApiClient, period: FinanceReportPeriod, canUse: () => boolean) => {
  const context = readTeamContentContext()
  return runInAdmittedTeamContent(context, async () => {
    if (!canUse()) throw new Error('Report unavailable')
    const key = crypto.randomUUID()
    const result = FinanceCashResultSchema.parse(await api.post(base + '/exports', { key, command: period }))
    if (result.key !== key) throw new Error('Report unavailable')
    return result
  })
}

export async function downloadCashReport(id: string, format: 'csv' | 'json', period: FinanceReportPeriod,
  token: string | null, canUse: () => boolean) {
  const context = readTeamContentContext()
  await runInAdmittedTeamContent(context, async () => {
    if (!canUse()) throw new Error('Report unavailable')
    // The server authorises each download and a changed team is refused, like every other Finance original.
    const bytes = Uint8Array.from(await readExportBytes(base + '/exports/' + encodeURIComponent(id) + '/' + format,
      token, 32 * 1024 * 1024, context))
    await saveDownloadBlob(new Blob([bytes], { type: format === 'csv' ? 'text/csv' : 'application/json' }),
      'cash-report-' + period.since + '--' + period.until + '.' + format, context)
  })
}

export async function downloadMonthlyPackage(model: AccountantPackageModel, month: string,
  token: string | null, canUse: () => boolean) {
  const context = readTeamContentContext()
  await runInAdmittedTeamContent(context, async () => {
    if (!canUse()) throw new Error('Report unavailable')
    const path = base + '/accountant-packages/' + encodeURIComponent(model.id) + '/' + encodeURIComponent(month)
    const bytes = Uint8Array.from(await readExportBytes(path, token, 32 * 1024 * 1024, context))
    if (!canUse()) throw new Error('Report unavailable')
    await saveDownloadBlob(new Blob([bytes], { type: 'application/zip' }), accountantPackageFilename(model, month), context)
  })
}

export function useMonthEndChecklist(month: string) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  return useFinancePageRead(['cash', 'month-end', month], async () => {
    const result = MonthEndChecklistSchema.parse(await api.get(base + '/month-end/' + encodeURIComponent(month)))
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId
      || result.month !== month)
      throw new Error('Month end scope')
    return result
  }, accountantMonth.safeParse(month).success)
}
