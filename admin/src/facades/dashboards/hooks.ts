import type {
  DashboardLayout,
  DashboardPresentation,
  DashboardWidgetProjection,
  WidgetDefinition,
} from '@nessie/schemas'
import { usePagedList } from '../pagination/usePagedList'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { fetchDashboard } from './fetchers'
import { dashboardKeys } from './keys'

export { fetchDashboard }

export type DashboardRecord = {
  id: string
  title: string
  description: string | null
  projectId: string
  layout: DashboardLayout
  presentation: DashboardPresentation
  revision: number
  createdBy: string
  createdByType: 'user' | 'agent'
  updatedAt: string
}

export type DashboardWidgetRecord = {
  id: string
  dashboardId: string
  sourceId: string
  kind: string
  schemaVersion: number
  spec: WidgetDefinition
  lockedAt: string | null
}

export type DashboardSourceRecord = {
  id: string
  name: string
  kind: 'http' | 'static'
  origin: string | null
  path: string | null
  transform: string | null
  outputColumns: { key: string; label: string; type: string; nullable: boolean }[]
  refreshMode: 'manual' | 'interval'
  intervalMinutes: number | null
  lastValidatedAt: string | null
  lastErrorCode: string | null
  credentialMode: string | null
}

export type DashboardVersionRecord = {
  id: string
  versionNumber: number
  summary: string
  authorType: 'user' | 'agent'
  authorId: string
  runId: string | null
  createdAt: string
}

export type DashboardSourceNote = {
  id: string
  name: string
  kind: 'http' | 'static'
  lastValidatedAt: string | null
  sourceReference: string | null
  canonicalUrl: string | null
  parser: string | null
  contentDigest: string | null
  originalAttachmentId: string | null
}

export type DashboardDetailRecord = DashboardRecord & {
  viewerCanDelete?: boolean
  /** Whether this reader may rename, arrange and change widgets; a member who may only look cannot. */
  viewerCanEdit?: boolean
  widgets: DashboardWidgetRecord[]
}

export const useDashboards = (projectId: string | undefined) => {
  const suffix = `?projectId=${encodeURIComponent(projectId ?? '')}`
  return useApiQuery<DashboardRecord[]>({
    enabled: Boolean(projectId),
    keepPrevious: true,
    path: `/api/v1/integrations/dashboards${suffix}`,
    queryKey: dashboardKeys.list(suffix),
  })
}

export const useDashboard = (dashboardId: string | undefined, enabled = true) =>
  useApiQuery<DashboardDetailRecord>({
    enabled: enabled && Boolean(dashboardId),
    keepPrevious: true,
    queryFn: (api) => fetchDashboard(api, dashboardId ?? ''),
    queryKey: dashboardKeys.detail(dashboardId),
  })

export const useWidgetData = (widgetId: string, options?: { compact?: boolean; enabled?: boolean }) => {
  const suffix = options?.compact ? '?compact=true' : ''
  return useApiQuery<DashboardWidgetProjection>({
    enabled: options?.enabled ?? true,
    keepPrevious: true,
    path: `/api/v1/integrations/dashboard-widgets/${widgetId}/data${suffix}`,
    queryKey: dashboardKeys.widgetDataView(widgetId, suffix),
    refetchOnWindowFocus: true,
  })
}

export const useRefreshWidgetData = () =>
  useApiMutation({
    mutationFn: (api, widgetId: string) =>
      api.post<{ enqueued: boolean; reason?: string }>(`/api/v1/integrations/dashboard-widgets/${widgetId}/refresh`, {}),
    onSettled: (_d, _e, _v, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: dashboardKeys.widgetDataAll })
    },
  })

export const useDashboardSources = () =>
  useApiQuery<DashboardSourceRecord[]>({
    path: '/api/v1/integrations/dashboard-sources',
    queryKey: dashboardKeys.sources,
  })

export const useDashboardVersions = (dashboardId: string | undefined) => usePagedList<DashboardVersionRecord>({
  enabled: Boolean(dashboardId),
  path: `/api/v1/integrations/dashboards/${dashboardId}/versions`,
  queryKey: dashboardKeys.versions(dashboardId ?? ''),
  paramPrefix: 'versions-',
  scope: dashboardId,
  preferenceKey: 'dashboard-versions',
})

export const useDashboardSourceNotes = (dashboardId: string | undefined) =>
  useApiQuery<DashboardSourceNote[]>({
    enabled: Boolean(dashboardId),
    keepPrevious: true,
    path: `/api/v1/integrations/dashboards/${dashboardId}/source-notes`,
    queryKey: dashboardKeys.sourceNotes(dashboardId),
  })

export const useCreateDashboard = () =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [dashboardKeys.all],
    mutationFn: (api, input: { title: string; description?: string; projectId: string }) =>
      api.post<DashboardRecord>('/api/v1/integrations/dashboards', input),
  })

export const useDeleteDashboard = () =>
  useApiMutation({
    invalidate: [dashboardKeys.all],
    mutationFn: (api, dashboardId: string) => api.delete(`/api/v1/integrations/dashboards/${dashboardId}`),
  })

export const useRenameDashboard = (dashboardId: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [dashboardKeys.all],
    mutationFn: (api, { title, revision }: { title: string; revision: number }) =>
      api.post<{ dashboard: DashboardRecord }>(`/api/v1/integrations/dashboards/${dashboardId}/deltas`, {
        schemaVersion: 1,
        mutationId: crypto.randomUUID(),
        baseRevision: revision,
        operations: [{ type: 'set_metadata', title }],
      }),
  })

export const useSaveLayout = (dashboardId: string) =>
  useApiMutation({
    invalidate: [dashboardKeys.detail(dashboardId), dashboardKeys.versions(dashboardId)],
    mutationFn: (api, { layout, revision }: { layout: DashboardLayout; revision?: number }) =>
      api.put<DashboardRecord>(
        `/api/v1/integrations/dashboards/${dashboardId}/layout`,
        layout,
        revision === undefined ? undefined : { 'if-match': String(revision) },
      ),
    onError: () => undefined,
  })

/** Leaving edit mode: the sitting's arrangement becomes a sealed version. */
export const useSealDashboardLayout = (dashboardId: string) =>
  useApiMutation({
    invalidate: [dashboardKeys.versions(dashboardId)],
    mutationFn: (api) => api.post<{ sealed: boolean }>(`/api/v1/integrations/dashboards/${dashboardId}/versions`, {}),
    onError: () => undefined,
  })

export const useRemoveWidget = (dashboardId: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [dashboardKeys.detail(dashboardId)],
    mutationFn: (api, widgetId: string) => api.delete(`/api/v1/integrations/dashboard-widgets/${widgetId}`),
  })

export const useSetWidgetLock = (dashboardId: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [dashboardKeys.detail(dashboardId)],
    mutationFn: (api, input: { widgetId: string; locked: boolean }) =>
      api.put(`/api/v1/integrations/dashboard-widgets/${input.widgetId}/lock`, { locked: input.locked }),
  })
