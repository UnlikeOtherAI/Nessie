import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useApiClient } from '../../providers/ApiClientProvider'
import { notifyMutationError } from '../../providers/ToastProvider'
import { invalidateThreadReadProjections } from './read-invalidation'
import { threadKeys } from './keys'

export type BulkReadScope =
  | { kind: 'threads' }
  | { kind: 'messages'; channelIds?: string[]; projectIds?: string[]; threadId?: string }

export const useBulkRead = () => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  const { t } = useTranslation('inbox')
  const mutation = useMutation({
    mutationFn: ({ kind, ...scope }: BulkReadScope) => kind === 'threads'
      ? api.post('/api/v1/messaging/threads/activity/read', {})
      : api.post('/api/v1/messaging/channels/unread/read', scope),
    onSuccess: async () => {
      invalidateThreadReadProjections(queryClient)
      await queryClient.invalidateQueries({ queryKey: threadKeys.activityRoot })
    },
    onError: () => notifyMutationError(t('markAllReadFailed')),
  })
  return { isPending: mutation.isPending, markAllRead: (scope: BulkReadScope) => mutation.mutate(scope) }
}
