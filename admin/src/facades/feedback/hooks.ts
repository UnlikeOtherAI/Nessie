import { useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { CreateFeedbackRequest, FeedbackRecord } from '../../lib/api-client'
import { feedbackKeys } from './keys'
import { usePagedList } from '../pagination/usePagedList'
import { FeedbackRecordSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'

export const useFeedback = () => usePagedList<FeedbackRecord>({ preferenceKey: 'feedback',
  path: '/api/feedback', queryKey: feedbackKeys.all, schema: FeedbackRecordSchema.array(),
})

export const useCreateFeedback = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: CreateFeedbackRequest) =>
      apiClient.post<FeedbackRecord>('/api/feedback', input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: feedbackKeys.all })
    },
  })
}
