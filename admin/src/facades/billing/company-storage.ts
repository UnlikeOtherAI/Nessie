import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { StorageReadV1, StorageMandateResultV1, StorageRecoveryResultV1 } from '@unlikeotherai/billing-statement-protocol'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useProductAccess } from './product-access'
import { companyStorageKeys, productAccessKeys } from './keys'
import { useUoaBillingCapability } from './hooks'
import { billingApiUrl, useBillingLocale } from './presentation'
import { openBillingHostedRedirect } from './hosted-navigation'

export const useUoaCompanyStorage = () => {
  const api = useApiClient()
  const locale = useBillingLocale()
  const capability = useUoaBillingCapability()
  const access = useProductAccess()
  const [now, setNow] = useState(Date.now)
  const denied = access.data?.availability === 'available' && !access.data.canReadCommercialNotices
  const manager = !denied && !capability.isError && capability.data?.canManageBilling === true
  const scope = JSON.stringify(capability.data?.scope ?? null)
  const query = useQuery<StorageReadV1>({ queryKey: companyStorageKeys.scope(scope, locale),
    queryFn: () => api.get(billingApiUrl('/api/billing/storage', locale)), enabled: manager,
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
    && Date.parse(query.data.valid_until) > now ? query.data : undefined }
}

export const useUoaCompanyStorageActions = () => {
  const api = useApiClient()
  const context = useTeamContentContext()
  const queryClient = useQueryClient()
  const locale = useBillingLocale()
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: companyStorageKeys.all })
    void queryClient.invalidateQueries({ queryKey: productAccessKeys.all })
  }
  const setup = useMutation({ mutationFn: async (input: { catalogId: string;
    consentVersion: 'company-storage-auto-expansion-v1'; accepted: true }) => {
    const result = await api.post<StorageMandateResultV1>(billingApiUrl('/api/billing/storage/setup', locale), input)
    if (result.state === 'open') await openBillingHostedRedirect({ redirect_url: result.url }, context)
    return result
  }, onSuccess: refresh })
  const recover = useMutation({ mutationFn: (expansionId: string) => api.post<StorageRecoveryResultV1>(
    billingApiUrl('/api/billing/storage/recover', locale), { expansionId }), onSuccess: refresh })
  return { setup, recover }
}
