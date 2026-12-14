import type { AppDetailRecord, ConnectionFieldInput, McpServerScopeType } from '@nessie/schemas'
import { useApiMutation } from '../shared/api-hooks'
import { appKeys } from './keys'
import { APPS_QUERY_KEY } from './hooks'

export type AppConnectScope = {
  connectionId?: string
  customAudience?: import('@nessie/schemas').AppCustomAudience
  accountLabel?: string
  /** Absent for `user` scope, where the server resolves the caller. */
  scopeId?: string
  scopeType: McpServerScopeType
  /** Values for an OAuth app's declared connection fields: where its sign-in happens. */
  connectionFields?: ConnectionFieldInput
}

export type CustomAppInput = {
  name?: string
  url: string
}

export type CustomAppResult = {
  app: AppDetailRecord
  appId: string
}

/** `POST /api/v1/integrations/apps/:slug/connect` — body is parsed by the connect flow before trusting. */
export const useConnectApp = (slug: string) =>
  useApiMutation({
    mutationFn: (api, scope: AppConnectScope) =>
      api.post<unknown>(`/api/v1/integrations/apps/${encodeURIComponent(slug)}/connect`, {
        scopeType: scope.scopeType,
        ...(scope.connectionId ? { connectionId: scope.connectionId } : {}),
        ...(scope.customAudience ? { customAudience: scope.customAudience } : {}),
        ...(scope.accountLabel ? { accountLabel: scope.accountLabel } : {}),
        ...(scope.scopeId ? { scopeId: scope.scopeId } : {}),
        ...(scope.connectionFields ? { connectionFields: scope.connectionFields } : {}),
      }),
    onSettled: (_d, _e, _v, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: APPS_QUERY_KEY })
    },
  })

/** Adds an app by address after discovering its connection requirements. */
export const useAddCustomApp = () =>
  useApiMutation({
    mutationFn: (api, input: CustomAppInput) => api.post<CustomAppResult>('/api/v1/integrations/apps/custom', input),
    onSuccess: (result, _v, { queryClient }) => {
      queryClient.setQueryData(appKeys.detail(result.app.slug ?? result.app.id), result.app)
      void queryClient.invalidateQueries({ queryKey: APPS_QUERY_KEY })
    },
  })

/** Stores one person's key for a pending app connection and refreshes app reads. */
export const useSetAppConnectionSecret = () =>
  useApiMutation({
    invalidate: [APPS_QUERY_KEY],
    mutationFn: (
      api,
      input: { connectionId: string; secret: string; shared: boolean; connectionFields?: ConnectionFieldInput },
    ) =>
      api.post<{ placement: string }>(`/api/v1/integrations/mcp/instances/${input.connectionId}/secret`, {
        secret: input.secret,
        shared: input.shared,
        ...(input.connectionFields ? { connectionFields: input.connectionFields } : {}),
      }),
  })
