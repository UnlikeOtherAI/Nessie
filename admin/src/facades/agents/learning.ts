import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { LearningEndpoints, type MemoryRevision } from '@remember-ninja/learning/contracts'
import { LearningConfigurationResponseSchema, LearningConnectionResponseSchema, type LearningConfiguration } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'

const key = (agentId: string) => ['agents', agentId, 'learning'] as const
const useLearningQueryKey = (agentId: string) => {
  const { me } = useAuthSession()
  return [...key(agentId), me?.user.id, me?.context.organizationId, me?.context.teamId, me?.session.sessionId] as const
}
type LearningInventory = ReturnType<typeof LearningEndpoints.inventory.output.parse>
export const useLearningConfiguration = (agentId: string, scope: 'personal' | 'shared', teamId: string | null) => {
  const client = useApiClient()
  const queryKey = useLearningQueryKey(agentId)
  return useQuery({ queryKey: [...queryKey, 'configuration', scope, teamId],
    enabled: Boolean(teamId),
    queryFn: () => client.get(`/api/agents/${agentId}/learning/configuration?scope=${scope}&teamId=${teamId}`,
      LearningConfigurationResponseSchema) })
}
export const useLearningMemories = (agentId: string, query: string, scope: 'personal' | 'shared', enabled: boolean) => {
  const client = useApiClient()
  const queryKey = useLearningQueryKey(agentId)
  return useQuery({ queryKey: [...queryKey, 'memories', query, scope], enabled,
    queryFn: () => client.post(`/api/agents/${agentId}/learning/discover`, { query, scope, limit: 50, mode: 'inspection' },
      undefined, LearningEndpoints.discover.output) })
}
export const useLearningInventory = (agentId: string, scope: 'personal' | 'shared', enabled: boolean) => {
  const client = useApiClient()
  const queryKey = useLearningQueryKey(agentId)
  return useInfiniteQuery<LearningInventory>({ queryKey: [...queryKey, 'inventory', scope], enabled,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: last => last.nextCursor ?? undefined,
    queryFn: ({ pageParam }) => client.post(`/api/agents/${agentId}/learning/inventory`,
      { scope, limit: 50, ...(pageParam ? { cursor: pageParam } : {}) },
      undefined, LearningEndpoints.inventory.output) })
}
export const useLearningRevision = (agentId: string, revisionId: string | null) => {
  const client = useApiClient()
  const queryKey = useLearningQueryKey(agentId)
  return useQuery({ queryKey: [...queryKey, 'revision', revisionId], enabled: Boolean(revisionId),
    queryFn: () => client.post(`/api/agents/${agentId}/learning/materialise`,
      { revisionId, maxTokens: 1_000_000, mode: 'inspection' }, undefined, LearningEndpoints.materialise.output) })
}
export const useLearningActions = (agentId: string) => {
  const client = useApiClient()
  const cache = useQueryClient()
  const check = useMutation({ mutationFn: () => client.post(`/api/agents/${agentId}/learning/check-connection`, {},
    undefined, LearningConnectionResponseSchema) })
  const update = useMutation({ mutationFn: (configuration: LearningConfiguration) => client.put(
    `/api/agents/${agentId}/learning/configuration`, configuration, undefined, LearningConfigurationResponseSchema),
  onSuccess: () => cache.invalidateQueries({ queryKey: key(agentId) }) })
  const edit = useMutation({ mutationFn: (input: { expectedRevisionId: string; markdown: string; requestId: string }) =>
    client.post(
    `/api/agents/${agentId}/learning/edit`, input, undefined, LearningEndpoints.admit.output),
  onSuccess: () => cache.invalidateQueries({ queryKey: key(agentId) }) })
  const forget = useMutation({ mutationFn: (revision: Pick<MemoryRevision, 'recordId'>) => client.post(
    `/api/agents/${agentId}/learning/forget`, { recordId: revision.recordId },
    undefined, LearningEndpoints.forget.output),
  onSuccess: () => cache.invalidateQueries({ queryKey: key(agentId) }) })
  return { update, edit, forget, check }
}
