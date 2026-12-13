import { useQueryClient } from '@tanstack/react-query'
import type { AppDetailRecord, ConnectionFieldInput, McpServerScopeType } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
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

/**
 * `POST /api/apps/:slug/connect`.
 *
 * Exposed on its own because the response is the whole contract — the three
 * outcomes a caller may have to render — and because a caller that only wants
 * to kick a connect off (a wizard, a retry from elsewhere) should not have to
 * take the window machinery with it. The body is unvalidated at this layer; the
 * flow parses it before believing it.
 */
export const useConnectApp = (slug: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (scope: AppConnectScope) => {
      const body = {
        scopeType: scope.scopeType,
        ...(scope.connectionId ? { connectionId: scope.connectionId } : {}),
        ...(scope.customAudience ? { customAudience: scope.customAudience } : {}),
        ...(scope.accountLabel ? { accountLabel: scope.accountLabel } : {}),
        ...(scope.scopeId ? { scopeId: scope.scopeId } : {}),
        ...(scope.connectionFields ? { connectionFields: scope.connectionFields } : {}),
      }
      return apiClient.post<unknown>(`/api/apps/${encodeURIComponent(slug)}/connect`, body)
    },
    onSettled: () => {
      // A failed probe may already have changed the connection's persisted
      // health, so refresh the Apps status even when Connect rejects.
      void queryClient.invalidateQueries({ queryKey: APPS_QUERY_KEY })
    },
  })
}

/**
 * Adds an app by address after discovering its connection requirements. The
 * resulting detail page opens the shared review dialog; it cannot create the
 * first account until the person confirms there.
 */
export const useAddCustomApp = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: CustomAppInput) =>
      apiClient.post<CustomAppResult>('/api/apps/custom', input),
    onSuccess: (result) => {
      queryClient.setQueryData(appKeys.detail(result.app.slug ?? result.app.id), result.app)
      void queryClient.invalidateQueries({ queryKey: APPS_QUERY_KEY })
    },
  })
}

/**
 * Stores one person's key for a pending app connection. The server accepts the
 * plaintext once and returns no secret material; all app reads are then
 * invalidated so the connection state re-renders from the authoritative row.
 */
export const useSetAppConnectionSecret = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      connectionId: string
      secret: string
      shared: boolean
      connectionFields?: ConnectionFieldInput
    }) =>
      apiClient.post<{ placement: string }>(`/api/mcp/instances/${input.connectionId}/secret`, {
        secret: input.secret,
        shared: input.shared,
        ...(input.connectionFields ? { connectionFields: input.connectionFields } : {}),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: APPS_QUERY_KEY })
    },
  })
}
