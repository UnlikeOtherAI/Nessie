import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import {
  ExecutorPairingClaimRequestSchema,
  ExecutorPairingClaimResponseSchema,
  ExecutorPairingOptionsSchema,
  ExecutorPairingPreviewSchema,
  ExecutorPairingOutcomeSchema,
  type ExecutorPairingClaimRequest,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { executorKeys } from './keys'

/** A duplicate resolves to its existing computer without another setup action. */
export const useExecutorPairingOutcome = (pairingId: string | null) => {
  const client = useApiClient()
  return useQuery({
    enabled: pairingId !== null,
    queryKey: executorKeys.pairingOutcome(pairingId),
    placeholderData: undefined,
    queryFn: () => client.get(`/api/executor-pairing/${pairingId}/outcome`, ExecutorPairingOutcomeSchema),
    refetchInterval: query => query.state.data?.status === 'waiting' || !query.state.data ? 3_000 : false,
    retry: false,
  })
}

export const useExecutorPairingOptions = (enabled: boolean) => {
  const client = useApiClient()
  return useQuery({
    enabled,
    queryKey: executorKeys.pairingOptions,
    queryFn: () => client.get('/api/executor-pairing/options', ExecutorPairingOptionsSchema),
    staleTime: 0,
  })
}

// Codes are transient form input, never query keys, URLs or persisted state.
export const usePreviewExecutorPairing = () => {
  const client = useApiClient()
  return useMutation({
    gcTime: 0,
    mutationFn: (code: string) => client.post(
      '/api/executor-pairing/preview', { code }, undefined, ExecutorPairingPreviewSchema,
    ),
  })
}

export const useClaimExecutorPairing = () => {
  const client = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    gcTime: 0,
    mutationFn: (input: ExecutorPairingClaimRequest) => client.post(
      '/api/executor-pairing/claim', ExecutorPairingClaimRequestSchema.parse(input),
      undefined, ExecutorPairingClaimResponseSchema,
    ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: executorKeys.all })
    },
  })
}
