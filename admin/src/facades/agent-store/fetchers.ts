import type { AgentListingDetail } from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'

/** Shared with `navigation/prewarm.ts`. */
export const fetchAgentListing = (apiClient: ApiClient, slug: string): Promise<AgentListingDetail> =>
  apiClient.get(`/api/agent-store/listings/${encodeURIComponent(slug)}`)
