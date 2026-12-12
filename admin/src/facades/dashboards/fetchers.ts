import type { ApiClient } from '../../lib/api-client'
import type { DashboardDetailRecord } from './hooks'

/** Shared with `navigation/prewarm.ts`; see `fetchThreadMessages` for why. */
export const fetchDashboard = (
  client: ApiClient,
  dashboardId: string,
): Promise<DashboardDetailRecord> =>
  client.get<DashboardDetailRecord>(`/api/v1/integrations/dashboards/${dashboardId}`)
