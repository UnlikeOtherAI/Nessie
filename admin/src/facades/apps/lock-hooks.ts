import { useMutation, useQueryClient } from '@tanstack/react-query'

import { useApiClient } from '../../providers/ApiClientProvider'
import { APPS_QUERY_KEY } from './hooks'

/**
 * Lock or unlock an app for member self-service — the catalogue's
 * `POST /api/mcp/catalog/:id/lock|unlock`, which had no control until the app
 * page's Manage tab. A lock stops new connections by members; accounts that
 * already exist keep working. The app's `id` is its catalogue entry's.
 *
 * The server decides who may (`canLockCatalogEntry`), and the page offers the
 * control only where `AppDetailRecord.canLock` says so; everything the lock
 * changes is an app read, so the whole family refreshes.
 */
export const useSetAppLocked = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { appId: string; locked: boolean }) =>
      apiClient.post<unknown>(
        `/api/mcp/catalog/${encodeURIComponent(input.appId)}/${input.locked ? 'lock' : 'unlock'}`,
        {},
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: APPS_QUERY_KEY })
    },
  })
}
