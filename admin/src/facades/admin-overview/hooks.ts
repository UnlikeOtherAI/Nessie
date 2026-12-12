import { useQuery } from '@tanstack/react-query'
import type { AdminOverviewResponse } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { adminOverviewKeys } from './keys'

/**
 * What an organisation administrator has to decide (`GET /api/v1/billing-platform/admin/overview`):
 * counts only, each under the gate of the page it opens. Re-read whenever the
 * page is opened and when the window comes back into focus — a decision made
 * on another page should leave this list at once.
 */
export const useAdminOverview = (enabled: boolean) => {
  const api = useApiClient()
  return useQuery<AdminOverviewResponse>({
    enabled,
    queryFn: () => api.get('/api/v1/billing-platform/admin/overview'),
    queryKey: adminOverviewKeys.all,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  })
}
