import { useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ExecutorVerificationChallengeSchema, RetainedIssuerApproveSchema, RetainedIssuerReviewSchema } from '@nessie/schemas'
import type { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useMutation } from '../../providers/useContentMutation'
import { useAdmittedQuery } from '../shared/api-hooks'
import { createRetainedImportTransport } from './retained-import-transport'
import { executorKeys } from './keys'

/** Every answer retires with its selected-team generation. Failed refetches
 * remain errors, not permission inferred from cached ready data.
 */
export const useRetainedImport = (executorId: string, enrollmentId?: string, grantId?: string) => {
  const api = useApiClient()
  const context = useTeamContentContext()
  const client = useQueryClient()
  const transport = useMemo(() => createRetainedImportTransport(api, executorId), [api, executorId])
  const options = { gcTime: 0, staleTime: 0, retry: false as const, placeholderData: undefined,
    refetchInterval: 5_000, refetchIntervalInBackground: false }
  const issuers = useAdmittedQuery({ ...options,
    queryKey: (generation) => executorKeys.retainedRead(generation, executorId, 'issuers'),
    queryFn: () => transport.discover() })
  const grants = useAdmittedQuery({ ...options,
    queryKey: (generation) => executorKeys.retainedRead(generation, executorId, 'grants'),
    queryFn: () => transport.listGrants() })
  const issuer = useAdmittedQuery({ ...options, enabled: Boolean(enrollmentId),
    queryKey: (generation) => executorKeys.retainedRead(generation, executorId, 'issuer', enrollmentId),
    queryFn: () => transport.readIssuer(enrollmentId!) })
  const grant = useAdmittedQuery({ ...options, enabled: Boolean(grantId),
    queryKey: (generation) => executorKeys.retainedRead(generation, executorId, 'grant', grantId),
    queryFn: () => transport.readGrant(grantId!) })
  const changed = () => {
    void client.invalidateQueries({ queryKey: executorKeys.retained(context.generation, executorId) })
    void client.invalidateQueries({ queryKey: executorKeys.catalogs })
  }
  const mutation = { retry: false as const, gcTime: 0, onSettled: changed }
  const requestIssuer = useMutation({ ...mutation,
    mutationFn: (input: Parameters<typeof transport.requestIssuer>[0]) =>
      transport.requestIssuer(input, { signal: context.signal }) })
  const revokeIssuer = useMutation({ ...mutation,
    mutationFn: (id: string) => transport.revokeIssuer(id, { signal: context.signal }) })
  const requestImport = useMutation({ ...mutation,
    mutationFn: (input: Parameters<typeof transport.requestImport>[0]) =>
      transport.requestImport(input, { signal: context.signal }) })
  const revokeGrant = useMutation({ ...mutation,
    mutationFn: (id: string) => transport.revokeGrant(id, { signal: context.signal }) })
  // Human-only: kept outside the transport offered to page tools. The backend
  // performs fresh UOA admission and actionDigest verification, never this hook.
  const verification = useMutation({ retry: false, gcTime: 0, mutationFn: async (id: string) => {
    await transport.readIssuer(id)
    return api.post(`/api/v1/executors/retained-t3-import/issuer-enrollments/${encodeURIComponent(id)}/verification`,
      {}, undefined, ExecutorVerificationChallengeSchema)
  } })
  const approve = useMutation({ ...mutation, mutationFn: async (input: {
    enrollmentId: string; approval: z.infer<typeof RetainedIssuerApproveSchema>
  }) => {
    await transport.readIssuer(input.enrollmentId)
    const result = await api.post(`/api/v1/executors/retained-t3-import/issuer-enrollments/${encodeURIComponent(input.enrollmentId)}/approve`,
      RetainedIssuerApproveSchema.parse(input.approval), undefined, RetainedIssuerReviewSchema)
    // Re-read through the same identity-checked path before displaying success.
    if (result.enrollmentId !== input.enrollmentId || result.challenge.executorId !== executorId) {
      throw new Error('Retained approval response mismatch.')
    }
    return transport.readIssuer(input.enrollmentId)
  } })
  return { issuers, grants, issuer, grant, requestIssuer, revokeIssuer,
    requestImport, revokeGrant, verification, approve }
}
export type RetainedImportFacade = ReturnType<typeof useRetainedImport>
