import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { AppLockScope, LockedAppListResponse } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { APPS_QUERY_KEY } from './hooks'
import { appKeys } from './keys'

/**
 * Lock or unlock an app for member self-service — the catalogue's
 * `POST /api/v1/integrations/mcp/catalog/:id/lock|unlock`. A lock stops new connections by
 * members; accounts that already exist keep working. The app's `id` is its
 * catalogue entry's.
 *
 * `scope` names which lock: `organization` locks the app for the viewer's
 * organisation alone, `instance` for every organisation on this Nessie. The
 * server decides who may set which (`catalogLockScopes`), and a surface offers
 * only the scopes the record's `lockScopes` names; everything a lock changes
 * is an app read, so the whole family refreshes.
 */
export const useSetAppLocked = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { appId: string; locked: boolean; scope: AppLockScope }) =>
      apiClient.post<unknown>(
        `/api/v1/integrations/mcp/catalog/${encodeURIComponent(input.appId)}/${input.locked ? 'lock' : 'unlock'}`,
        { scope: input.scope },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: APPS_QUERY_KEY })
    },
  })
}

/**
 * Every app locked for the viewer's organisation, whole — by the instance
 * administrator or by the organisation itself — with which locks hold each
 * and which of those the viewer may lift. Company connections' Locked apps;
 * the read answers that page's audience (owners and admins) only.
 */
export const useLockedApps = (enabled = true) => {
  const apiClient = useApiClient()

  return useQuery<LockedAppListResponse>({
    enabled,
    queryKey: appKeys.locked,
    queryFn: () => apiClient.get<LockedAppListResponse>('/api/v1/integrations/apps?locked=true'),
  })
}
