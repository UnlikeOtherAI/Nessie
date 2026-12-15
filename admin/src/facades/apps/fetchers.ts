import type { AppDetailRecord } from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'

/** Shared with `navigation/prewarm.ts`. */
export const fetchApp = (
  apiClient: ApiClient,
  slug: string,
): Promise<AppDetailRecord> =>
  apiClient.get(`/api/v1/integrations/apps/${encodeURIComponent(slug)}`)
