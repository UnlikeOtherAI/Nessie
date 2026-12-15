import { FeedbackRecordSchema } from '@nessie/schemas'
import type { CreateFeedbackRequest, FeedbackRecord } from '../../lib/api-client'
import { usePagedList } from '../pagination/usePagedList'
import { useApiMutation } from '../shared/api-hooks'
import { feedbackKeys } from './keys'

export const useFeedback = () =>
  usePagedList<FeedbackRecord>({
    path: '/api/v1/billing-platform/feedback',
    preferenceKey: 'feedback',
    queryKey: feedbackKeys.all,
    schema: FeedbackRecordSchema.array(),
  })

export const useCreateFeedback = () =>
  useApiMutation<FeedbackRecord, CreateFeedbackRequest>({
    invalidate: [feedbackKeys.all],
    mutationFn: (apiClient, input) => apiClient.post<FeedbackRecord>('/api/v1/billing-platform/feedback', input),
  })
