import { ApiClientError } from '@nessie/client-core'
import {
  HubSpotSyncCandidatesSchema,
  HubSpotSyncItemsSchema,
  HubSpotSyncRunSchema,
  HubSpotSyncSchemasSchema,
  HubSpotSyncSettingsSchema,
  type HubSpotSyncConfig,
  type HubSpotSyncConnectSchema,
  type HubSpotSyncDecision,
  type HubSpotSyncDirection,
  type HubSpotSyncGroup,
} from '@nessie/schemas'
import type { z } from 'zod'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { usePagedList } from '../pagination/usePagedList'
import { hubSpotSyncKeys } from './keys'

export const syncErrorCode = (error: unknown): string =>
  error instanceof ApiClientError ? (error.code ?? 'UNAVAILABLE') : 'UNAVAILABLE'

const path = (team: string) => `/api/v1/comms/hubspot-sync/${encodeURIComponent(team)}`

export const useHubSpotSyncSettings = (viewer: string) =>
  useApiQuery({
    enabled: Boolean(viewer),
    path: '/api/v1/comms/hubspot-sync',
    queryKey: hubSpotSyncKeys.settings(viewer),
    refetchInterval: (query) =>
      query.state.data?.teams.some((team) => team.run && ['scanning', 'applying'].includes(team.run.state)) ? 2000 : false,
    schema: HubSpotSyncSettingsSchema,
  })

export const useHubSpotSyncSchema = (viewer: string, team: string, group: HubSpotSyncGroup, enabled: boolean) =>
  useApiQuery({
    enabled,
    path: `${path(team)}/schema?group=${group}`,
    queryKey: hubSpotSyncKeys.schema(viewer, team, group),
    schema: HubSpotSyncSchemasSchema,
  })

export type SyncCommand =
  | { kind: 'connect'; body: z.infer<typeof HubSpotSyncConnectSchema> }
  | { kind: 'disconnect' }
  | { kind: 'config'; body: HubSpotSyncConfig }
  | { kind: 'prepare'; body: { group: HubSpotSyncGroup; direction: HubSpotSyncDirection } }
  | { kind: 'preview' }
  | { kind: 'step'; runId: string }
  | { kind: 'action'; runId: string; action: 'apply' | 'stop' | 'resume' | 'adopt' }
  | { kind: 'decision'; runId: string; itemId: string; body: HubSpotSyncDecision | { action: 'refresh' } }

export const useHubSpotSyncCommand = (viewer: string, team: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [hubSpotSyncKeys.viewer(viewer)],
    mutationFn: async (api, command: SyncCommand) => {
      const base = path(team)
      switch (command.kind) {
        case 'connect': return api.post(`${base}/connection`, command.body)
        case 'disconnect': return api.delete(`${base}/connection`)
        case 'config': return api.put(`${base}/config`, command.body)
        case 'prepare': return api.post(`${base}/prepare`, command.body)
        case 'preview': return HubSpotSyncRunSchema.parse(await api.post(`${base}/runs`, {}))
        case 'step': return HubSpotSyncRunSchema.parse(await api.post(`${base}/runs/${command.runId}/step`, {}))
        case 'action': return HubSpotSyncRunSchema.parse(
          await api.post(`${base}/runs/${command.runId}/action`, { action: command.action }),
        )
        case 'decision': return api.post(`${base}/runs/${command.runId}/items/${command.itemId}/decision`, command.body)
      }
    },
  })

export const useHubSpotSyncItems = (viewer: string, team: string, runId: string, enabled: boolean) =>
  usePagedList({
    preferenceKey: 'hubspot-sync-review', backward: 'trail', limit: 10,
    queryKey: hubSpotSyncKeys.items(viewer, team, runId, ''), enabled,
    path: `${path(team)}/runs/${runId}/items`, schema: HubSpotSyncItemsSchema,
    items: (data) => data.items,
    meta: (data) => ({ hasMore: Boolean(data.nextCursor), nextCursor: data.nextCursor, prevCursor: null }),
    paramPrefix: 'sync-review-', scope: runId,
  })

export const useHubSpotSyncCandidates = (team: string, runId: string, itemId: string) =>
  useApiMutation({
    mutationFn: async (api, query: { query: string } | { recordId: string }) =>
      HubSpotSyncCandidatesSchema.parse(
        await api.get(`${path(team)}/runs/${runId}/items/${itemId}/candidates?${new URLSearchParams(query)}`),
      ),
  })
