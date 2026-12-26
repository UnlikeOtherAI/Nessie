import type {
  OrganisationCycles, OrganisationCycle, OrganisationInvoices, OrganisationInvoice, BillingHistoryMode,
} from './organisation-types'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useUoaBillingCapability } from './hooks'
import { billingApiUrl, useBillingLocale } from './presentation'
import { billingKeys } from './keys'



/**
 * What the two history screens say above their lists. A family is one household: it is told neither about
 * the teams of an organisation nor that its bills are real, only when it looks at a sandbox.
 */
const useBillingHistoryWords = (mode: BillingHistoryMode | undefined) => {
  const family = useAuthSession().me?.context.teamInterface === 'family'
  return { introduced: !family, statedMode: family && mode === 'live' ? undefined : mode }
}

export const useBillingCycleReads = (cursor: string | null, selectedId: string | null) => {
  const [params] = useSearchParams()
  const mode = params.get('billing_mode')
  const billingMode: BillingHistoryMode | undefined = mode === 'live' || mode === 'sandbox' ? mode : undefined
  const api = useApiClient()
  const locale = useBillingLocale()
  const capability = useUoaBillingCapability()
  const scopeKey = JSON.stringify({ scope: capability.data?.scope ?? null, locale, billingMode })
  const canRead = capability.isSuccess && capability.data.canManageBilling === true
  // The API validates the public document schema and exact subject before relaying it.
  // Browser schema compilation requires eval, which the hosted CSP correctly refuses.
  const read = <T,>(path: string): Promise<T> => {
    if (!canRead) throw new ApiClientError('Access denied', 'FORBIDDEN', 403)
    return api.get<T>(path)
  }
  const list = useQuery<OrganisationCycles>({
    enabled: canRead,
    queryKey: billingKeys.cycles(scopeKey, cursor),
    queryFn: () => read(billingApiUrl(`/api/v1/billing-platform/billing/cycles?${new URLSearchParams({ ...(cursor ? { cursor } : {}), ...(billingMode ? { billing_mode: billingMode } : {}) })}`, locale)),
    retry: false,
    staleTime: 0,
  })
  const detail = useQuery<OrganisationCycle>({
    enabled: canRead && selectedId !== null,
    queryKey: billingKeys.cycle(scopeKey, selectedId),
    queryFn: () => read(billingApiUrl(`/api/v1/billing-platform/billing/cycles/detail?${new URLSearchParams({ cycle_id: selectedId ?? '', ...(billingMode ? { billing_mode: billingMode } : {}) })}`, locale)),
    retry: false,
    staleTime: 0,
  })
  return { capability, scopeKey, canRead, list, detail, billingMode, ...useBillingHistoryWords(billingMode) }
}

export const useBillingInvoiceReads = (month: string, cursor: string | null, selectedId: string | null) => {
  const [params] = useSearchParams()
  const mode = params.get('billing_mode')
  const billingMode: BillingHistoryMode | undefined = mode === 'live' || mode === 'sandbox' ? mode : undefined
  const api = useApiClient()
  const locale = useBillingLocale()
  const capability = useUoaBillingCapability()
  const scopeKey = JSON.stringify({ scope: capability.data?.scope ?? null, locale, billingMode })
  const canRead = capability.isSuccess && capability.data.canManageBilling === true
  const read = <T,>(path: string): Promise<T> => {
    if (!canRead) throw new ApiClientError('Access denied', 'FORBIDDEN', 403)
    return api.get<T>(path)
  }
  const list = useQuery<OrganisationInvoices>({
    enabled: canRead && selectedId === null,
    queryKey: billingKeys.invoices(scopeKey, month, cursor),
    queryFn: () => read(billingApiUrl(`/api/v1/billing-platform/billing/invoices?${new URLSearchParams({
      charge_month: month, ...(billingMode ? { billing_mode: billingMode } : {}), ...(cursor ? { cursor } : {}),
    })}`, locale)),
    retry: false,
    staleTime: 0,
  })
  const detail = useQuery<OrganisationInvoice>({
    enabled: canRead && selectedId !== null,
    queryKey: billingKeys.invoice(scopeKey, month, selectedId),
    queryFn: () => read(billingApiUrl(`/api/v1/billing-platform/billing/invoices/detail?${new URLSearchParams({
      invoice_id: selectedId ?? '', charge_month: month, ...(billingMode ? { billing_mode: billingMode } : {}),
    })}`, locale)),
    retry: false,
  })
  return { capability, scopeKey, canRead, list, detail, billingMode, ...useBillingHistoryWords(billingMode) }
}
