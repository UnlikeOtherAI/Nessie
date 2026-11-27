import type { ApiClient } from '@nessie/client-core'
import { FinanceConversionPreviewSchema, FinanceReportingPageSchema, type FinanceConversionRequest,
  type FinanceReportingCommand, type FinanceReportingQuery } from '@nessie/schemas/finance-reporting'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../lib/team-content-context'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'
import { submitCashOperation } from './api'

const base = '/api/finance/cash/preferences'
export function useReportingPreferences(query: FinanceReportingQuery) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  const params = new URLSearchParams({ page: String(query.page) })
  if (query.from) params.set('from', query.from)
  if (query.to) params.set('to', query.to)
  if (query.date) params.set('date', query.date)
  return useFinancePageRead(['cash', 'reporting-preferences', params.toString()], async () => {
    const result = FinanceReportingPageSchema.parse(await api.get(base + '?' + params))
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId
      || result.page !== query.page)
      throw new Error('Finance preferences scope mismatch')
    return result
  }, true, { renewInPlace: true })
}

export const saveReportingPreferences = (api: ApiClient, command: FinanceReportingCommand, canUse: () => boolean) =>
  submitCashOperation(api, base, 'reporting', command, canUse)

export async function previewReportingConversion(api: ApiClient, input: FinanceConversionRequest, canUse: () => boolean,
  organizationId: string, teamId: string) {
  const scope = readTeamContentContext()
  return runInAdmittedTeamContent(scope, async () => {
    if (!canUse()) throw new Error('unavailable')
    const result = FinanceConversionPreviewSchema.parse(await api.post(base + '/conversion', input))
    if (!canUse() || result.organizationId !== organizationId || result.teamId !== teamId) throw new Error('unavailable')
    return result.conversion
  })
}
