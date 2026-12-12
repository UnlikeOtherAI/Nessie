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
      await api.post('/api/v1/inference/model-prices', { models: pairs })),
    placeholderData: undefined,
    retry: false,
    staleTime: 0,
    refetchInterval: 60_000,
  })
  const [clock, setClock] = useState(Date.now)
  const now = Math.max(clock, Date.now())
  const evidenceEnds = query.data?.models.flatMap((model) => model.dimensions.flatMap((dimension) =>
    dimension.evidence_expires_at ? [Date.parse(dimension.evidence_expires_at)] : [])) ?? []
  const deadline = query.data
    ? Math.min(Date.parse(query.data.expiresAt), ...evidenceEnds.filter((end) => end > now)) : undefined
  useEffect(() => {
    if (deadline === undefined) return
    const timer = window.setTimeout(() => setClock(Date.now()), Math.max(0, deadline - Date.now()) + 1)
    return () => window.clearTimeout(timer)
  }, [deadline])
  const fresh = query.data && Date.parse(query.data.expiresAt) > now
  return { ...query, data: fresh ? query.data : undefined }
}
