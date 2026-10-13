import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useProductAccess } from './product-access'
import { useUoaBillingCapability } from './hooks'
import { billingApiUrl, useBillingLocale } from './presentation'

type ManagerProjection = { can_manage: boolean; valid_until?: string }

/** Storage and seats share the same bounded manager visibility, never each other's data. */
export const useCompanyManagerRead = <T extends ManagerProjection>(path: string,
  key: (scope: string, locale: string) => readonly unknown[]) => {
  const api = useApiClient()
  const locale = useBillingLocale()
  const capability = useUoaBillingCapability()
  const access = useProductAccess()
  const [now, setNow] = useState(Date.now)
  const denied = access.data?.availability === 'available' && !access.data.canReadCommercialNotices
  const manager = !denied && !capability.isError && capability.data?.canManageBilling === true
  const scope = JSON.stringify(capability.data?.scope ?? null)
  const query = useQuery<T>({ queryKey: key(scope, locale),
    queryFn: () => api.get(billingApiUrl(path, locale)), enabled: manager,
    retry: false, staleTime: 0, refetchOnWindowFocus: true, refetchInterval: manager ? 30_000 : false })
  const expires = query.data?.can_manage ? query.data.valid_until : null
  useEffect(() => {
    setNow(Date.now())
    if (!expires) return
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, Date.parse(expires) - Date.now()))
    return () => window.clearTimeout(timer)
  }, [expires, query.dataUpdatedAt])
  return { ...query, manager: manager && query.data?.can_manage !== false,
    data: manager && !query.isError && query.data?.can_manage
      && query.data.valid_until && Date.parse(query.data.valid_until) > now
      ? query.data as Extract<T, { can_manage: true }> : undefined }
}
