import type { AdminOverviewResponse } from '@nessie/schemas'
import { useApiQuery } from '../shared/api-hooks'
import { adminOverviewKeys } from './keys'

export const useAdminOverview = (enabled: boolean) =>
  useApiQuery<AdminOverviewResponse>({
    enabled,
    path: '/api/v1/billing-platform/admin/overview',
    queryKey: adminOverviewKeys.all,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  })
