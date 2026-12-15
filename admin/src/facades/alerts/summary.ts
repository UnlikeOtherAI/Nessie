import { useApiQuery } from '../shared/api-hooks'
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

export const useAttentionSummary = () =>
  useApiQuery<AttentionSummary>({
    path: '/api/v1/messaging/alerts/summary',
    queryKey: alertKeys.summary,
    refetchInterval: ATTENTION_REFRESH_MS,
  })
