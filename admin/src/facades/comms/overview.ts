import {
  keepPreviousData,
  useIsFetching,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useCallback } from 'react'
import {
  CommsAccountAttentionSchema,
  CommsConversationCountsSchema,
  CommsConversationStageCountsSchema,
  CommsOverviewLifecycleSchema,
  CommsOverviewStagesSchema,
  CommsOverviewQueueSchema,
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

import { useApiClient } from '../../providers/ApiClientProvider'
import { customerCommsKeys } from './keys'
import { useCrmIdentity } from '../comms-crm/records'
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

const withTeam = (params: Record<string, string>, teamId: string): string =>
  new URLSearchParams({ ...params, ...(teamId ? { teamId } : {}) }).toString()

/**
 * Open conversations per Inbox view, from the same where-builder as the list.
 * An empty `teamId` is every team the reader may see. A team switch keeps the
 * previous numbers on screen until the new ones land: counts are the reader's
 * own entitlement either way, never another person's content.
 */
const commsCountsQuery = (api: ReturnType<typeof useApiClient>, teamId: string) => ({
  queryKey: customerCommsKeys.counts(teamId),
  placeholderData: keepPreviousData,
  refetchInterval: 60_000,
  queryFn: async (): Promise<CommsConversationCounts> => CommsConversationCountsSchema.parse(
    await api.get(`/api/v1/comms/conversations/counts?${withTeam({}, teamId)}`),
  ),
})

export const useCommsAccountAttention = (enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    queryKey: customerCommsKeys.accountAttention, enabled, refetchInterval: 15_000,
    queryFn: async () => CommsAccountAttentionSchema.parse(await api.get('/api/v1/comms/conversations/account-attention')),
  })
}

export const useCommsCounts = (teamId = '') => {
  const api = useApiClient()
  return useQuery<CommsConversationCounts>(commsCountsQuery(api, teamId))
}

/**
 * Each listed team's own open conversations, by team id: one read per team,
 * under the key `useCommsCounts(teamId)` reads, so a team's number is the
 * same wherever it is shown. A team whose read has not landed is absent.
 */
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

/**
 * Open conversations per lifecycle stage of their contact, for the Inbox
 * menu's stage rows. Each read asks the CRM about every linked contact in an
 * open conversation, so it runs only while those rows are on screen.
 */
export const useCommsStageCounts = (teamId: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery<CommsConversationStageCounts>({
    queryKey: customerCommsKeys.stageCounts(teamId),
    enabled,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
    queryFn: async () => CommsConversationStageCountsSchema.parse(await api.get(
      `/api/v1/comms/conversations/stage-counts?${withTeam({}, teamId)}`,
    )),
  })
}

export const useCommsOverviewQueue = (tab: CommsOverviewQueueTab, page: number, teamId: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery<CommsOverviewQueue>({
    queryKey: customerCommsKeys.overviewQueue(tab, page, teamId),
    enabled,
    placeholderData: keepPreviousData,
    queryFn: async () => CommsOverviewQueueSchema.parse(await api.get(
      `/api/v1/comms/overview/queue?${withTeam({ tab, page: String(page) }, teamId)}`,
    )),
  })
}

export const useCommsOverviewTeam = (teamId: string, enabled = true) => {
  const api = useApiClient()
  return useQuery<CommsOverviewTeam>({
    queryKey: customerCommsKeys.overviewTeam(teamId),
    enabled,
    placeholderData: keepPreviousData,
    queryFn: async () => CommsOverviewTeamSchema.parse(await api.get(
      `/api/v1/comms/overview/team?${withTeam({}, teamId)}`,
    )),
  })
}

export const useCommsOverviewTrend = (
  days: CommsOverviewTrendDays, timeZone: string, teamId: string, enabled: boolean,
) => {
  const api = useApiClient()
  return useQuery<CommsOverviewTrend>({
    queryKey: customerCommsKeys.overviewTrend(days, timeZone, teamId),
    enabled,
    placeholderData: keepPreviousData,
    queryFn: async () => CommsOverviewTrendSchema.parse(await api.get(
      `/api/v1/comms/overview/trend?${withTeam({ days: String(days), tz: timeZone }, teamId)}`,
    )),
  })
}

export const useCommsOverviewLifecycle = (teamId: string, enabled = true) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useQuery<CommsOverviewLifecycle>({
    queryKey: customerCommsKeys.overviewLifecycle(teamId, identity),
    enabled,
    placeholderData: undefined,
    queryFn: async () => CommsOverviewLifecycleSchema.parse(await api.get(
      `/api/v1/comms/overview/lifecycle?${withTeam({}, teamId)}`,
    )),
  })
}

/** Stage links and labels do not wait for customer-record counts. */
export const fetchCommsStages = async (api: ReturnType<typeof useApiClient>, teamId: string) => {
  const result = CommsOverviewStagesSchema.parse(await api.get(
    `/api/v1/comms/overview/stages?${withTeam({}, teamId)}`,
  ))
  // A provider outage is a failed read, so TanStack keeps its last valid data.
  // Removed configuration is a successful result and replaces the old choices.
  if (result.state === 'unavailable') throw new Error('CRM_STAGE_METADATA_UNAVAILABLE')
  return result
}

export const useCommsStages = (teamId: string, enabled = true) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  const query = useQuery({
    queryKey: customerCommsKeys.stages(teamId, identity), enabled,
    queryFn: () => fetchCommsStages(api, teamId),
  })
  // Every consumer hides old choices after a refusal, including dropdowns.
  return query.isError && !retainCommsReadAfterError(query) ? { ...query, data: undefined } : query
}

/** Whether any Dashboard card is reading right now — Refresh's busy state. */
export const useCommsOverviewFetching = (): boolean =>
  useIsFetching({ queryKey: customerCommsKeys.overview }) > 0

/** Refetch every Dashboard card on screen, and the counts beside it. */

export const useRefreshCommsOverview = () => {
  const client = useQueryClient()
  return useCallback(async () => {
    await Promise.all([
      client.refetchQueries({ queryKey: customerCommsKeys.overview, type: 'active' }),
      client.refetchQueries({ queryKey: customerCommsKeys.countsRoot, type: 'active' }),

    ])
  }, [client])
}
