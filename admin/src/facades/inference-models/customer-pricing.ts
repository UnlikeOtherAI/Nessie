import { ModelCustomerPricesSchema } from '@nessie/schemas'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useApiClient } from '../../providers/ApiClientProvider'
import { inferenceModelKeys } from './keys'

/** The selected-team query boundary owns scope; UOA owns every price. */
export const useModelCustomerPrices = (models: { provider: string; model: string }[]) => {
  const api = useApiClient()
  const pairs = models.map(({ provider, model }) => ({ provider, model }))
  const query = useQuery({
    enabled: pairs.length > 0,
    queryKey: inferenceModelKeys.customerPrices(JSON.stringify(pairs)),
    queryFn: async () => ModelCustomerPricesSchema.parse(
      await api.post('/api/inference/model-prices', { models: pairs })),
    placeholderData: undefined,
    retry: false,
    staleTime: 0,
    refetchInterval: 60_000,
  })
  const [clock, setClock] = useState(Date.now)
  const expiresAt = query.data?.expiresAt
  useEffect(() => {
    if (!expiresAt) return
    const timer = window.setTimeout(() => setClock(Date.now()), Math.max(0, Date.parse(expiresAt) - Date.now()) + 1)
    return () => window.clearTimeout(timer)
  }, [expiresAt])
  const fresh = query.data && Date.parse(query.data.expiresAt) > Math.max(clock, Date.now())
  return { ...query, data: fresh ? query.data : undefined }
}
