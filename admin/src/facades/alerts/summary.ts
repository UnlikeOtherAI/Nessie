import { useQuery } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { alertKeys } from './keys'

export type AttentionSummarySection = {
  projects: Record<string, number>
  total: number
  versions?: Record<string, string>
}

export type AttentionSummary = {
  assignedWork: AttentionSummarySection
  knowledge: AttentionSummarySection
  unreadCount: number
}

export const ATTENTION_REFRESH_MS = 15_000

export const useAttentionSummary = () => {
  const apiClient = useApiClient()
  return useQuery<AttentionSummary>({
    queryKey: alertKeys.summary,
    queryFn: () => apiClient.get('/api/alerts/summary'),
    refetchInterval: ATTENTION_REFRESH_MS,
  })
}
