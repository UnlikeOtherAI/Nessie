import type { ApiClient } from '@nessie/client-core'
import { ApiClientError } from '@nessie/client-core'
import {
  CountryTaxCalculationRequestSchema,
  CountryTaxCalculationResultSchema,
  type CountryTaxCalculationRequest,
  type CountryTaxCalculationResult,
} from '@nessie/schemas/finance-country-tax'
import {
  FinanceEntityCreateInputSchema,
  FinanceEntityListResponseSchema,
  FinanceEntitySchema,
  FinanceEntityUpdateInputSchema,
  type FinanceEntity,
  type FinanceEntityCreateInput,
  type FinanceEntityUpdateInput,
} from '@nessie/schemas/finance-entities'
import { z } from 'zod'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../lib/team-content-context'
import { useScopedFinanceRead } from '../finance-shared/read'

export { EU_UK_COUNTRY_CODES } from '@nessie/schemas/finance-entities'
export type {
  EuUkCountryCode,
  FinanceEntity,
  FinanceEntityCreateInput,
  FinanceEntityKind,
  FinanceEntityListResponse,
  FinanceEntityUpdateInput,
} from '@nessie/schemas/finance-entities'

const ENTITIES_PATH = '/api/v1/finance/entities'

const COUNTRY_DEFAULT_CURRENCY: Readonly<Record<string, string>> = {
  GB: 'GBP',
  CZ: 'CZK',
  PL: 'PLN',
  SE: 'SEK',
  DK: 'DKK',
  HU: 'HUF',
  RO: 'RON',
}

export function defaultCurrencyForCountry(countryCode: string): string {
  return COUNTRY_DEFAULT_CURRENCY[countryCode.toUpperCase()] ?? 'EUR'
}

export type FinanceEntityErrorKey = 'conflict' | 'notFound' | 'denied' | 'invalid' | 'unavailable'

export function financeEntityErrorKey(error: unknown): FinanceEntityErrorKey {
  if (error instanceof ApiClientError) {
    if (error.code === 'FINANCE_ENTITY_CONFLICT' || error.status === 409) return 'conflict'
    if (error.code === 'FINANCE_ENTITY_NOT_FOUND' || error.status === 404) return 'notFound'
    if (error.status === 401 || error.status === 403) return 'denied'
    if (error.status === 400 || error.status === 422) return 'invalid'
  }
  if (error instanceof z.ZodError) return 'invalid'
  return 'unavailable'
}

export const useFinanceEntities = (enabled = true) =>
  useScopedFinanceRead(
    ['finance', 'entities'],
    ENTITIES_PATH,
    FinanceEntityListResponseSchema,
    { audience: 'team', enabled, scopeError: 'Finance entities scope mismatch' },
  )

export const createFinanceEntity = (
  api: ApiClient,
  input: FinanceEntityCreateInput,
  canUse: () => boolean,
): Promise<FinanceEntity> =>
  runInAdmittedTeamContent(readTeamContentContext(), async () => {
    if (!canUse()) throw new Error('unavailable')
    const parsed = FinanceEntityCreateInputSchema.parse(input)
    return FinanceEntitySchema.parse(await api.post(ENTITIES_PATH, parsed))
  })

export const updateFinanceEntity = (
  api: ApiClient,
  entityId: string,
  input: FinanceEntityUpdateInput,
  canUse: () => boolean,
): Promise<FinanceEntity> =>
  runInAdmittedTeamContent(readTeamContentContext(), async () => {
    if (!canUse()) throw new Error('unavailable')
    const parsed = FinanceEntityUpdateInputSchema.parse(input)
    return FinanceEntitySchema.parse(
      await api.patch(`${ENTITIES_PATH}/${encodeURIComponent(entityId)}`, parsed),
    )
  })

export const runEntityDemoTaxCalculation = (
  api: ApiClient,
  entityId: string,
  payload: CountryTaxCalculationRequest,
  canUse: () => boolean,
): Promise<CountryTaxCalculationResult> =>
  runInAdmittedTeamContent(readTeamContentContext(), async () => {
    if (!canUse()) throw new Error('unavailable')
    const parsed = CountryTaxCalculationRequestSchema.parse(payload)
    return CountryTaxCalculationResultSchema.parse(
      await api.post(`${ENTITIES_PATH}/${encodeURIComponent(entityId)}/tax-calculate`, parsed),
    )
  })
