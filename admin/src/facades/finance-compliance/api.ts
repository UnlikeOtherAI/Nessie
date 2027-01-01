import type { ApiClient } from '@nessie/client-core'
import { ApiClientError } from '@nessie/client-core'
import {
  CheckRegisterMonitorInputSchema,
  CountryCatalogueEntrySchema,
  CreateComplianceObligationInputSchema,
  CreateRegisterMonitorInputSchema,
  FinanceComplianceDashboardResponseSchema,
  FinanceComplianceObligationSchema,
  FinanceRegisterChangeEventSchema,
  FinanceRegisterMonitorSchema,
  UpdateComplianceObligationInputSchema,
  type GbVatSchedule,
  type CheckRegisterMonitorInput,
  type CreateComplianceObligationInput,
  type CreateRegisterMonitorInput,
  type UpdateComplianceObligationInput,
} from '@nessie/schemas/finance-compliance'
import { z } from 'zod'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../lib/team-content-context'
import { useFinanceGetRead, useScopedFinanceRead } from '../finance-shared/read'

export type {
  GbVatSchedule,
  CheckRegisterMonitorInput,
  CountryCatalogueEntry,
  CountryExportObligationSpec,
  CountryNationalRegisterSpec,
  CreateComplianceObligationInput,
  CreateRegisterMonitorInput,
  FinanceComplianceDashboardResponse,
  FinanceComplianceObligation,
  FinanceRegisterChangeEvent,
  FinanceRegisterMonitor,
  RegisterDiffEntry,
  RegisterMonitorMode,
  RegisterMonitorStatus,
  RegisterSnapshot,
  UpdateComplianceObligationInput,
} from '@nessie/schemas/finance-compliance'

const COMPLIANCE_BASE = '/api/v1/finance/compliance'
const REGISTERS_BASE = '/api/v1/finance/registers'
const ENTITIES_BASE = '/api/v1/finance/entities'

const CatalogueResponseSchema = z.object({ countries: z.array(CountryCatalogueEntrySchema) }).strict()
const SeedObligationsResponseSchema = z.object({
  entityId: z.string().uuid(),
  taxYear: z.number().int(),
  obligations: z.array(FinanceComplianceObligationSchema),
  monitor: FinanceRegisterMonitorSchema,
}).strict()
const CheckMonitorResponseSchema = z.object({
  monitor: FinanceRegisterMonitorSchema,
  changeEvent: FinanceRegisterChangeEventSchema.nullable(),
  updatedObligations: z.array(FinanceComplianceObligationSchema),
}).strict()

export type SeedObligationsResponse = z.infer<typeof SeedObligationsResponseSchema>
export type CheckMonitorResponse = z.infer<typeof CheckMonitorResponseSchema>
export type ComplianceErrorKey =
  | 'vatHistory' | 'notFound' | 'conflict' | 'denied' | 'invalid' | 'adapterUnavailable' | 'fetchFailed' | 'unavailable'

export function complianceErrorKey(error: unknown): ComplianceErrorKey {
  if (error instanceof ApiClientError) {
    if (error.code === 'FINANCE_UK_VAT_HISTORY') return 'vatHistory'
    if (error.code === 'FINANCE_COMPLIANCE_NOT_FOUND' || error.status === 404) return 'notFound'
    if (error.code === 'FINANCE_COMPLIANCE_CONFLICT' || error.status === 409) return 'conflict'
    if (error.code === 'FINANCE_REGISTER_ADAPTER_UNAVAILABLE' || error.status === 422) return 'adapterUnavailable'
    if (error.code === 'FINANCE_REGISTER_FETCH_FAILED' || error.status === 502) return 'fetchFailed'
    if (error.status === 401 || error.status === 403) return 'denied'
    if (error.code === 'FINANCE_COMPLIANCE_INVALID' || error.status === 400) return 'invalid'
  }
  return error instanceof z.ZodError ? 'invalid' : 'unavailable'
}

const runWrite = <T>(canUse: () => boolean, work: () => Promise<T>): Promise<T> =>
  runInAdmittedTeamContent(readTeamContentContext(), async () => {
    if (!canUse()) throw new Error('unavailable')
    return work()
  })

export const useComplianceDashboard = (
  filters?: { entityId?: string; countryCode?: string },
  enabled = true,
) => useScopedFinanceRead(
  ['finance', 'compliance', 'dashboard', filters?.entityId ?? '', filters?.countryCode ?? ''],
  `${COMPLIANCE_BASE}/dashboard`,
  FinanceComplianceDashboardResponseSchema,
  {
    enabled,
    params: { entityId: filters?.entityId || undefined, countryCode: filters?.countryCode || undefined },
    scopeError: 'Finance compliance dashboard scope mismatch',
  },
)

export const useComplianceCatalogue = (countryCode?: string, enabled = true) =>
  useFinanceGetRead(
    ['finance', 'compliance', 'catalogue', countryCode ?? ''],
    `${COMPLIANCE_BASE}/catalogue`,
    CatalogueResponseSchema,
    { enabled, params: { countryCode: countryCode || undefined } },
  )

export const seedEntityObligations = (
  api: ApiClient,
  entityId: string,
  taxYear: number,
  canUse: () => boolean,
  gbVatSchedule?: GbVatSchedule,
): Promise<SeedObligationsResponse> => runWrite(canUse, async () =>
  SeedObligationsResponseSchema.parse(
    await api.post(`${ENTITIES_BASE}/${encodeURIComponent(entityId)}/obligations/seed`, { taxYear, ...(gbVatSchedule ? { gbVatSchedule } : {}) }),
  ))

export const createComplianceObligation = (
  api: ApiClient,
  input: CreateComplianceObligationInput,
  canUse: () => boolean,
) => runWrite(canUse, async () => {
  const parsed = CreateComplianceObligationInputSchema.parse(input)
  return FinanceComplianceObligationSchema.parse(await api.post(`${COMPLIANCE_BASE}/obligations`, parsed))
})

export const updateComplianceObligation = (
  api: ApiClient,
  obligationId: string,
  input: UpdateComplianceObligationInput,
  canUse: () => boolean,
) => runWrite(canUse, async () => {
  const parsed = UpdateComplianceObligationInputSchema.parse(input)
  const url = `${COMPLIANCE_BASE}/obligations/${encodeURIComponent(obligationId)}`
  return FinanceComplianceObligationSchema.parse(await api.patch(url, parsed))
})

export const upsertRegisterMonitor = (
  api: ApiClient,
  input: CreateRegisterMonitorInput,
  canUse: () => boolean,
) => runWrite(canUse, async () => {
  const parsed = CreateRegisterMonitorInputSchema.parse(input)
  return FinanceRegisterMonitorSchema.parse(await api.post(`${REGISTERS_BASE}/monitors`, parsed))
})

export const checkRegisterMonitor = (
  api: ApiClient,
  monitorId: string,
  input: CheckRegisterMonitorInput,
  canUse: () => boolean,
): Promise<CheckMonitorResponse> => runWrite(canUse, async () => {
  const parsed = CheckRegisterMonitorInputSchema.parse(input)
  const url = `${REGISTERS_BASE}/monitors/${encodeURIComponent(monitorId)}/check`
  return CheckMonitorResponseSchema.parse(await api.post(url, parsed))
})

export const acknowledgeRegisterChange = (
  api: ApiClient,
  eventId: string,
  canUse: () => boolean,
) => runWrite(canUse, async () => {
  const url = `${REGISTERS_BASE}/changes/${encodeURIComponent(eventId)}/acknowledge`
  return FinanceRegisterChangeEventSchema.parse(await api.post(url, {}))
})
