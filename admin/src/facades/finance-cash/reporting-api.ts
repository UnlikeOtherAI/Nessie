import type { ApiClient } from '@nessie/client-core'
import {
  FinanceConversionPreviewSchema, FinanceReportingPageSchema,
  type FinanceConversionRequest, type FinanceReportingCommand, type FinanceReportingQuery,
} from '@nessie/schemas/finance-reporting'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../lib/team-content-context'
import { buildQueryString } from '../../lib/url'
import { useScopedFinanceRead } from '../finance-shared/read'
import { submitCashOperation } from './api'

const base = '/api/v1/finance/cash/preferences'

export function useReportingPreferences(query: FinanceReportingQuery) {
  const qs = buildQueryString({ page: query.page, from: query.from, to: query.to, date: query.date })
  return useScopedFinanceRead(['cash', 'reporting-preferences', qs], `${base}?${qs}`, FinanceReportingPageSchema, {
    scopeError: 'Finance preferences scope mismatch',
    verify: result => result.page === query.page,
  })
}

export const saveReportingPreferences = (api: ApiClient, command: FinanceReportingCommand, canUse: () => boolean) =>
  submitCashOperation(api, base, 'reporting', command, canUse)

export async function previewReportingConversion(
  api: ApiClient, input: FinanceConversionRequest, canUse: () => boolean, organizationId: string, teamId: string,
) {
  return runInAdmittedTeamContent(readTeamContentContext(), async () => {
    if (!canUse()) throw new Error('unavailable')
    const result = FinanceConversionPreviewSchema.parse(await api.post(base + '/conversion', input))
    if (!canUse() || result.organizationId !== organizationId || result.teamId !== teamId) throw new Error('unavailable')
    return result.conversion
  })
}
