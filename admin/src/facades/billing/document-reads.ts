import { useQuery } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useUoaBillingCapability } from './hooks'
import { billingApiUrl, useBillingLocale } from './presentation'
import { billingKeys } from './keys'
import { billingCyclesContract, billingCycleContract, billingInvoicesContract, billingInvoiceContract } from './document-contracts'

import type { BillingCyclesListV2, BillingCycleDetailV2, BillingCustomerInvoicesListV1, BillingCustomerInvoiceDetailV1 } from '@unlikeotherai/billing-statement-protocol'

export const useBillingCycleReads = (cursor: string | null, selectedId: string | null) => {
  const api = useApiClient()
  const locale = useBillingLocale()
  const capability = useUoaBillingCapability()
  const scopeKey = JSON.stringify({ scope: capability.data?.scope ?? null, locale })
  const canRead = capability.data?.canManageBilling === true
  const read: typeof api.get = (path, schema) => {
    if (!canRead) throw new ApiClientError('Access denied', 'FORBIDDEN', 403)
    return api.get(path, schema)
  }
  const list = useQuery<BillingCyclesListV2>({
    enabled: canRead,
    queryKey: billingKeys.cycles(scopeKey, cursor),
    queryFn: () => read(billingApiUrl(`/api/billing/cycles${cursor ? `?${new URLSearchParams({ cursor })}` : ''}`, locale), billingCyclesContract),
    retry: false,
    staleTime: 0,
  })
  const detail = useQuery<BillingCycleDetailV2>({
    enabled: canRead && selectedId !== null,
    queryKey: billingKeys.cycle(scopeKey, selectedId),
    queryFn: () => read(billingApiUrl(`/api/billing/cycles/detail?${new URLSearchParams({ cycle_id: selectedId ?? '' })}`, locale), billingCycleContract),
    retry: false,
    staleTime: 0,
  })
  return { capability, scopeKey, canRead, list, detail }
}

export const useBillingInvoiceReads = (month: string, cursor: string | null, selectedId: string | null) => {
  const api = useApiClient()
  const locale = useBillingLocale()
  const capability = useUoaBillingCapability()
  const scopeKey = JSON.stringify({ scope: capability.data?.scope ?? null, locale })
  const canRead = capability.data?.canManageBilling === true
  const read: typeof api.get = (path, schema) => {
    if (!canRead) throw new ApiClientError('Access denied', 'FORBIDDEN', 403)
    return api.get(path, schema)
  }
  const list = useQuery<BillingCustomerInvoicesListV1>({
    enabled: canRead,
    queryKey: billingKeys.invoices(scopeKey, month, cursor),
    queryFn: () => read(billingApiUrl(`/api/billing/invoices?${new URLSearchParams({
      charge_month: month, ...(cursor ? { cursor } : {}),
    })}`, locale), billingInvoicesContract),
    retry: false,
  })
  const detail = useQuery<BillingCustomerInvoiceDetailV1>({
    enabled: canRead && selectedId !== null,
    queryKey: billingKeys.invoice(scopeKey, month, selectedId),
    queryFn: () => read(billingApiUrl(`/api/billing/invoices/detail?${new URLSearchParams({
      invoice_id: selectedId ?? '', charge_month: month,
    })}`, locale), billingInvoiceContract),
    retry: false,
  })
  return { capability, scopeKey, canRead, list, detail }
}

