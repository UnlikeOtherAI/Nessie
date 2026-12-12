import type { AppLockScope, LockedAppListResponse } from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { APPS_QUERY_KEY } from './hooks'
import { appKeys } from './keys'

/** Lock or unlock an app for member self-service (`organization` or `instance` scope). */
export const useSetAppLocked = () =>
  useApiMutation({
    invalidate: [APPS_QUERY_KEY],
    mutationFn: (api, input: { appId: string; locked: boolean; scope: AppLockScope }) =>
      api.post<unknown>(
        `/api/v1/integrations/mcp/catalog/${encodeURIComponent(input.appId)}/${input.locked ? 'lock' : 'unlock'}`,
        { scope: input.scope },
      ),
  })

/** Every app locked for the viewer's organisation (owner/admin read). */
export const useLockedApps = (enabled = true) =>
  useApiQuery<LockedAppListResponse>({
    enabled,
    path: '/api/v1/integrations/apps?locked=true',
    queryKey: appKeys.locked,
  })
