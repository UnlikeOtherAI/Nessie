import { useCallback } from 'react'
import { keepPreviousData, useIsFetching, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CommsAccountAttentionSchema,
  CommsConversationCountsSchema,
  CommsConversationStageCountsSchema,
  CommsOverviewLifecycleSchema,
  CommsOverviewQueueSchema,
  CommsOverviewStagesSchema,
  CommsOverviewTeamSchema,
  CommsOverviewTrendSchema,
  type CommsConversationCounts,
  type CommsConversationStageCounts,
  type CommsOverviewLifecycle,
  type CommsOverviewQueue,
  type CommsOverviewQueueTab,
  type CommsOverviewTeam,
  type CommsOverviewTrend,
  type CommsOverviewTrendDays,
} from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useCrmIdentity } from '../comms-crm/records'
import { useApiQuery } from '../shared/api-hooks'
import { customerCommsKeys } from './keys'
import { retainCommsReadAfterError } from './refresh'

export type {
  CommsConversationCounts,
  CommsOverviewLifecycle,
  CommsOverviewQueue,
  CommsOverviewQueueTab,
  CommsOverviewTeam,
  CommsOverviewTrend,
  CommsOverviewTrendDays,
}

const commsCountsQuery = (api: ReturnType<typeof useApiClient>, teamId: string) => ({
  queryKey: customerCommsKeys.counts(teamId),
  placeholderData: keepPreviousData,
  refetchInterval: 60_000,
  queryFn: async (): Promise<CommsConversationCounts> =>
    CommsConversationCountsSchema.parse(await api.get(withQueryParams('/api/v1/comms/conversations/counts', { teamId }))),
})

export const useCommsAccountAttention = (enabled: boolean) =>
  useApiQuery({
    enabled,
    queryFn: async (api) => CommsAccountAttentionSchema.parse(await api.get('/api/v1/comms/conversations/account-attention')),
    queryKey: customerCommsKeys.accountAttention,
    refetchInterval: 15_000,
  })

export const useCommsCounts = (teamId = '') => {
  const api = useApiClient()
  return useQuery<CommsConversationCounts>(commsCountsQuery(api, teamId))
}

export const useCommsTeamOpenCounts = (teamIds: readonly string[]): Record<string, number> => {
  const api = useApiClient()
  return useQueries({
    queries: teamIds.map((teamId) => commsCountsQuery(api, teamId)),
    combine: (results) => Object.fromEntries(results.flatMap((result, index) => {
      const teamId = teamIds[index]
      return teamId !== undefined && result.data ? [[teamId, result.data.all]] : []
    })),
  })
}

export const useCommsStageCounts = (teamId: string, enabled: boolean) =>
  useApiQuery<CommsConversationStageCounts>({
    enabled,
    keepPrevious: true,
    queryFn: async (api) =>
      CommsConversationStageCountsSchema.parse(
        await api.get(withQueryParams('/api/v1/comms/conversations/stage-counts', { teamId })),
      ),
    queryKey: customerCommsKeys.stageCounts(teamId),
    refetchInterval: 60_000,
  })

export const useCommsOverviewQueue = (tab: CommsOverviewQueueTab, page: number, teamId: string, enabled: boolean) =>
  useApiQuery<CommsOverviewQueue>({
    enabled,
    keepPrevious: true,
    queryFn: async (api) =>
      CommsOverviewQueueSchema.parse(await api.get(withQueryParams('/api/v1/comms/overview/queue', { tab, page, teamId }))),
    queryKey: customerCommsKeys.overviewQueue(tab, page, teamId),
  })

export const useCommsOverviewTeam = (teamId: string, enabled = true) =>
  useApiQuery<CommsOverviewTeam>({
    enabled,
    keepPrevious: true,
    queryFn: async (api) =>
      CommsOverviewTeamSchema.parse(await api.get(withQueryParams('/api/v1/comms/overview/team', { teamId }))),
    queryKey: customerCommsKeys.overviewTeam(teamId),
  })

export const useCommsOverviewTrend = (
  days: CommsOverviewTrendDays,
  timeZone: string,
  teamId: string,
  enabled: boolean,
) =>
  useApiQuery<CommsOverviewTrend>({
    enabled,
    keepPrevious: true,
    queryFn: async (api) =>
      CommsOverviewTrendSchema.parse(
        await api.get(withQueryParams('/api/v1/comms/overview/trend', { days, tz: timeZone, teamId })),
      ),
    queryKey: customerCommsKeys.overviewTrend(days, timeZone, teamId),
  })

export const useCommsOverviewLifecycle = (teamId: string, enabled = true) => {
  const identity = useCrmIdentity()
  return useApiQuery<CommsOverviewLifecycle>({
    enabled,
    placeholderData: undefined,
    queryFn: async (api) =>
      CommsOverviewLifecycleSchema.parse(await api.get(withQueryParams('/api/v1/comms/overview/lifecycle', { teamId }))),
    queryKey: customerCommsKeys.overviewLifecycle(teamId, identity),
  })
}

export const fetchCommsStages = async (api: ReturnType<typeof useApiClient>, teamId: string) => {
  const result = CommsOverviewStagesSchema.parse(await api.get(withQueryParams('/api/v1/comms/overview/stages', { teamId })))
  if (result.state === 'unavailable') throw new Error('CRM_STAGE_METADATA_UNAVAILABLE')
  return result
}

export const useCommsStages = (teamId: string, enabled = true) => {
  const identity = useCrmIdentity()
  const query = useApiQuery({
    enabled,
    queryFn: (api) => fetchCommsStages(api, teamId),
    queryKey: customerCommsKeys.stages(teamId, identity),
  })
  return query.isError && !retainCommsReadAfterError(query) ? { ...query, data: undefined } : query
}

export const useCommsOverviewFetching = (): boolean =>
  useIsFetching({ queryKey: customerCommsKeys.overview }) > 0

export const useRefreshCommsOverview = () => {
  const client = useQueryClient()
  return useCallback(async () => {
    await Promise.all([
      client.refetchQueries({ queryKey: customerCommsKeys.overview, type: 'active' }),
      client.refetchQueries({ queryKey: customerCommsKeys.countsRoot, type: 'active' }),
    ])
  }, [client])
}
