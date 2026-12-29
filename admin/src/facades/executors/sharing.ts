import { useMutationState, useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { useMutation } from '../../providers/useContentMutation'
import { ExecutorRenameSchema, ExecutorSharingViewSchema, type ExecutorSharingChange } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { executorKeys } from './keys'

export const useExecutorSharing = (executorId: string, teamId?: string, accessVersion?: string) =>
  useApiQuery({
    // Never edit another machine's or team's sharing while this identity loads.
    placeholderData: undefined,
    queryKey: executorKeys.sharing(executorId, teamId, accessVersion),
    enabled: Boolean(teamId),
    // A list row reads this to decide whether the viewer may edit sharing.
    retry: (count, error) => !(error instanceof ApiClientError && error.status === 403) && count < 2,
    queryFn: (client) => client.get(
      withQueryParams(`/api/v1/executors/${executorId}/sharing`, { teamId }),
      ExecutorSharingViewSchema,
    ),
  })

export const useUpdateExecutorSharing = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationKey: executorKeys.sharingUpdate,
    mutationFn: ({ executorId, ...body }: { executorId: string; teamId: string; change: ExecutorSharingChange }) =>
      client.put(`/api/v1/executors/${executorId}/sharing`, body),
    onSuccess: () => cache.invalidateQueries({ queryKey: executorKeys.all }),
  })
}

/** Both responsive copies of a row's control observe the same pending change and refusal. */
export const useExecutorSharingChangeState = (executorId: string, teamId?: string) => useMutationState({
  filters: {
    mutationKey: executorKeys.sharingUpdate,
    predicate: ({ state }) => {
      const input = state.variables
      return typeof input === 'object' && input !== null && 'executorId' in input && 'teamId' in input
        && input.executorId === executorId && input.teamId === teamId
    },
  },
  select: ({ state }) => ({ error: state.error, pending: state.status === 'pending' }),
}).at(-1)

/** A computer's name, changed by someone who manages it; every list naming it reads again. */
export const useRenameExecutor = () =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [executorKeys.all],
    mutationFn: (client, { executorId, label }: { executorId: string; label: string }) =>
      client.patch(`/api/v1/executors/${executorId}`, { label }, undefined, ExecutorRenameSchema),
  })
