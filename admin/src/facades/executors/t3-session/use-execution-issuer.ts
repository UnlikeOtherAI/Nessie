import { useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { T3ExecutionIssuerApproveInput } from '@nessie/schemas/t3-session/execution-issuer'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { useMutation } from '../../../providers/useContentMutation'
import { executorKeys } from '../keys'
import { createT3ExecutionIssuerTransport } from './execution-issuer-transport'

export const useT3ExecutionIssuer = (executorId: string, signal: AbortSignal, enrollmentId?: string) => {
  const api = useApiClient()
  const context = useTeamContentContext()
  const client = useQueryClient()
  const transport = useMemo(() => createT3ExecutionIssuerTransport(api, executorId, signal, context),
    [api, executorId, signal, context])
  const options = { enabled: context.key !== null && !signal.aborted, gcTime: 0, staleTime: 0,
    retry: false as const, placeholderData: undefined, refetchInterval: 5_000, refetchIntervalInBackground: false }
  const offers = useQuery({ ...options, queryKey: executorKeys.executionIssuer(context.generation, executorId, 'offers'),
    queryFn: transport.discover })
  const enrollments = useQuery({ ...options, queryKey: executorKeys.executionIssuer(context.generation, executorId, 'list'),
    queryFn: transport.list })
  const review = useQuery({ ...options, enabled: options.enabled && Boolean(enrollmentId),
    queryKey: executorKeys.executionIssuer(context.generation, executorId, enrollmentId ?? 'none'),
    queryFn: () => transport.read(enrollmentId!) })
  const changed = () => {
    void client.invalidateQueries({ queryKey: executorKeys.executionIssuers(context.generation, executorId) })
    void client.invalidateQueries({ queryKey: executorKeys.catalogs })
  }
  const mutation = { gcTime: 0, retry: false as const, onSettled: changed }
  const request = useMutation({ ...mutation, mutationFn: transport.request })
  const verification = useMutation({ ...mutation, mutationFn: transport.verification })
  const approve = useMutation({ ...mutation,
    mutationFn: (input: { id: string; approval: T3ExecutionIssuerApproveInput }) =>
      transport.approve(input.id, input.approval) })
  const revoke = useMutation({ ...mutation, mutationFn: transport.revoke })
  return { offers, enrollments, review, request, verification, approve, revoke }
}
export type T3ExecutionIssuerFacade = ReturnType<typeof useT3ExecutionIssuer>
