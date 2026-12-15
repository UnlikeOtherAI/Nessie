import { useTranslation } from 'react-i18next'
import { notifyMutationError } from '../../providers/ToastProvider'
import { useApiMutation } from '../shared/api-hooks'
import { invalidateThreadReadProjections } from './read-invalidation'
import { threadKeys } from './keys'

export type BulkReadScope =
  | { kind: 'threads' }
  | { kind: 'messages'; channelIds?: string[]; projectIds?: string[]; threadId?: string }

export const useBulkRead = () => {
  const { t } = useTranslation('inbox')
  const mutation = useApiMutation<unknown, BulkReadScope>({
    waitForInvalidation: true,
    invalidate: [threadKeys.activityRoot],
    mutationFn: (api, { kind, ...scope }) =>
      kind === 'threads' ? api.post('/api/v1/messaging/threads/activity/read', {}) : api.post('/api/v1/messaging/channels/unread/read', scope),
    onError: () => notifyMutationError(t('markAllReadFailed')),
    onSuccess: (_data, _vars, { queryClient }) => { invalidateThreadReadProjections(queryClient) },
  })
  return { isPending: mutation.isPending, markAllRead: (scope: BulkReadScope) => mutation.mutate(scope) }
}
