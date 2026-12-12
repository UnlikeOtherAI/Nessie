import { useQuery } from '@tanstack/react-query'
import { ApiClientError, type ApiClient } from '@nessie/client-core'
import {
  SystemToolFeedbackListSchema,
  SystemToolFeedbackReportSchema,
  type SystemToolFeedbackQuerySchema,
} from '@nessie/schemas'
import type { z } from 'zod'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useIsSuperAdmin } from '../auth/hooks'
import { useApiQuery } from '../shared/api-hooks'
import { systemToolFeedbackKeys } from './keys'

export const toolFeedbackListOptions = (
  api: ApiClient,
  permitted: boolean,
  query: z.infer<typeof SystemToolFeedbackQuerySchema>,
  enabled = true,
) => ({
  enabled: permitted && enabled,
  queryFn: () => {
    if (!permitted) throw new ApiClientError('Access denied', 'FORBIDDEN', 403)
    return api.get(withQueryParams('/api/v1/billing-platform/ops/tool-feedback', query), SystemToolFeedbackListSchema)
  },
  queryKey: systemToolFeedbackKeys.list(query),
  staleTime: 30_000,
})

export const useToolFeedbackList = (query: z.infer<typeof SystemToolFeedbackQuerySchema>, enabled: boolean) =>
  useQuery(toolFeedbackListOptions(useApiClient(), useIsSuperAdmin(), query, enabled))

export const useToolFeedbackDetail = (id?: string) => {
  const permitted = useIsSuperAdmin()
  return useApiQuery({
    enabled: permitted && Boolean(id),
    queryFn: (api) => {
      if (!permitted || !id) throw new ApiClientError('Access denied', 'FORBIDDEN', 403)
      return api.get(`/api/v1/billing-platform/ops/tool-feedback/${encodeURIComponent(id)}`, SystemToolFeedbackReportSchema)
    },
    queryKey: systemToolFeedbackKeys.detail(id),
  })
}
