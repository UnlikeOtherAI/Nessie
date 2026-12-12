import { useQuery } from '@tanstack/react-query'
import { ApiClientError, type ApiClient } from '@nessie/client-core'
import { SystemToolFeedbackListSchema, SystemToolFeedbackReportSchema,
  type SystemToolFeedbackQuerySchema } from '@nessie/schemas'
import type { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useIsSuperAdmin } from '../auth/hooks'
import { systemToolFeedbackKeys } from './keys'

export const toolFeedbackListOptions = (api: ApiClient, permitted: boolean,
  query: z.infer<typeof SystemToolFeedbackQuerySchema>, enabled = true) => ({
  queryKey: systemToolFeedbackKeys.list(query), staleTime: 30_000, enabled: permitted && enabled,
  queryFn: () => {
    if (!permitted) throw new ApiClientError('Access denied', 'FORBIDDEN', 403)
    const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, String(value)]))
    return api.get(`/api/v1/billing-platform/ops/tool-feedback?${params}`, SystemToolFeedbackListSchema)
  },
})
export const useToolFeedbackList = (query: z.infer<typeof SystemToolFeedbackQuerySchema>, enabled: boolean) =>
  useQuery(toolFeedbackListOptions(useApiClient(), useIsSuperAdmin(), query, enabled))
export const useToolFeedbackDetail = (id?: string) => {
  const api = useApiClient()
  const permitted = useIsSuperAdmin()
  return useQuery({
    queryKey: systemToolFeedbackKeys.detail(id), enabled: permitted && Boolean(id),
    queryFn: () => {
      if (!permitted || !id) throw new ApiClientError('Access denied', 'FORBIDDEN', 403)
      return api.get(`/api/v1/billing-platform/ops/tool-feedback/${encodeURIComponent(id)}`, SystemToolFeedbackReportSchema)
    },
  })
}
