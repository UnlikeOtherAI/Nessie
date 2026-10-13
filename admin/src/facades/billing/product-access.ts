import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { hasCommercialNoticeMetadata, ProductAccessSchema, type ProductAccess } from '@nessie/schemas'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'
import { useApiClient } from '../../providers/ApiClientProvider'
import { productAccessKeys } from './keys'

export const useProductAccess = () => {
  const api = useApiClient()
  const session = useOptionalAuthSession()
  const me = session?.me
  const [now, setNow] = useState(Date.now)
  const query = useQuery<ProductAccess>({
    queryKey: productAccessKeys.scope(me?.user.id, me?.context.organizationId,
      me?.context.teamId, me?.session.sessionId),
    queryFn: async () => ProductAccessSchema.parse(await api.get('/api/product-access')),
    enabled: Boolean(me), staleTime: 30_000, retry: false,
    refetchInterval: me?.auth.providerType === 'uoa' ? 60_000 : false,
    refetchIntervalInBackground: false, refetchOnWindowFocus: true,
  })
  const validUntil = query.data?.validUntil
  useEffect(() => {
    setNow(Date.now())
    if (!validUntil) return
    // React Query retains data after an error. Expire the displayed receipt even
    // if no request completes and no other screen state causes a render.
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, Date.parse(validUntil) - Date.now()))
    return () => window.clearTimeout(timer)
  }, [validUntil, query.dataUpdatedAt])
  const data = query.data
  const expired = data?.availability === 'available'
    && (!data.validUntil || Date.parse(data.validUntil) <= now)
  return { ...query, data: data && (expired || (query.isError && data.availability !== 'local')) ? {
    ...data, availability: 'unavailable' as const, validUntil: null, historyWindowDays: 14 as const,
    membership: 'unavailable' as const, uploads: 'unavailable' as const,
    canReadCommercialNotices: false,
    storageCapacityBytes: null, storageUsedBytes: null,
  } : data }
}

/** Previously cached chat rows obey the same current window while a refresh is in flight. */
export const productHistoryVisible = (
  access: ProductAccess | undefined, createdAt: string, now = Date.now(),
): boolean => (access?.historyWindowDays === null && (access.availability === 'local'
  || (access.availability === 'available' && access.validUntil !== null && Date.parse(access.validUntil) > now)))
  || Date.parse(createdAt) >= now - 14 * 24 * 60 * 60_000

export const productMessageVisible = (access: ProductAccess | undefined,
  message: { createdAt: string; metadata?: unknown }): boolean => productHistoryVisible(access, message.createdAt)
  && (!hasCommercialNoticeMetadata(message.metadata) || access?.canReadCommercialNotices === true)
