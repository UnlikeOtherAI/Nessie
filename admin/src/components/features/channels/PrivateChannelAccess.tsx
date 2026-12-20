import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { ChannelDirectoryEntry, ChannelRecord } from '@nessie/schemas'
import type { ThreadMessageRecord } from '../../../lib/api-client'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useMutation } from '../../../providers/useContentMutation'
import { channelKeys } from '../../../facades/channels/keys'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { threadKeys } from '../../../facades/threads/keys'
import { claimError } from '../../../lib/claimed-errors'
import { userDisplayLabel } from '../../../lib/user-display-label'
import { FormError } from '../../shared/FormActions'
import { formatClock } from './channel-feed'

type LimitedChannel = Extract<ChannelDirectoryEntry, { access: 'limited' }>

export const PrivateChannelDoor = ({ entry }: { entry: LimitedChannel }) => {
  const { t } = useTranslation(['channels', 'common'])
  const api = useApiClient()
  const cache = useQueryClient()
  const request = useMutation({
    mutationFn: () => api.post<void>(`/api/v1/messaging/channels/${entry.id}/access-requests`),
    onError: claimError,
    onSuccess: async () => {
      await cache.cancelQueries({ queryKey: channelKeys.detail(entry.id) })
      cache.setQueryData<LimitedChannel | ChannelRecord>(
        channelKeys.detail(entry.id),
        (current) => current && 'access' in current && current.access === 'limited'
          ? { ...current, accessRequestState: 'pending' }
          : { ...entry, accessRequestState: 'pending' },
      )
      await Promise.all([
        cache.invalidateQueries({ queryKey: channelKeys.detail(entry.id) }),
        cache.invalidateQueries({ queryKey: channelKeys.locked }),
      ])
    },
  })
  const pending = entry.accessRequestState === 'pending' || request.isSuccess
  return <section className="flex h-full flex-col items-center justify-center gap-3 p-5 text-center">
    <h1 className="text-lg font-bold">{t('channelAccess.private')}</h1>
    {entry.accessRequestState !== 'archived' && (pending
      ? <>
        <button className="admin-button admin-button-secondary" disabled type="button">
          {t('channelAccess.pending')}
        </button>
        <p className="text-sm text-[var(--tx2)]" role="status">{t('channelAccess.pendingDescription')}</p>
      </>
      : <button className="admin-button admin-button-primary" disabled={request.isPending}
          onClick={() => request.mutate()} type="button">
          {request.isPending ? t('channelAccess.requesting') : t('channelAccess.request')}
        </button>)}
    <FormError>
      {request.error ? formErrorMessage(request.error, t('forms.actionFailed', { ns: 'common' })) : undefined}
    </FormError>
  </section>
}

export const ChannelAccessNotice = ({ message, channelId, canGrant }: {
  message: ThreadMessageRecord; channelId: string | null; canGrant: boolean
}) => {
  const { t } = useTranslation(['channels', 'common'])
  const api = useApiClient()
  const cache = useQueryClient()
  const grant = useMutation({
    mutationFn: () => api.post<void>(`/api/v1/messaging/channels/${channelId}/access-requests/${message.id}/grant`),
    onError: claimError,
    onSuccess: async () => {
      await Promise.all([cache.invalidateQueries({ queryKey: threadKeys.messages(message.threadId) }),
        cache.invalidateQueries({ queryKey: channelKeys.all })])
    },
  })
  const event = message.metadata?.channelAccess
  const actor = userDisplayLabel(message.author?.displayName)
  const requesterName = typeof message.metadata?.requesterName === 'string' ? message.metadata.requesterName : null
  const requestLabel = event === 'requested' ? t('channelAccess.requestOpen', { actor })
    : t('channelAccess.requested', { actor })
  return <div className="flex flex-wrap items-baseline gap-2 px-5 py-2 text-sm text-[var(--tx2)]">
    <span>{event === 'granted' ? t('channelAccess.granted', { actor, requester: userDisplayLabel(requesterName) })
      : requestLabel}</span>
    <time dateTime={message.createdAt} className="text-xs">{formatClock(message.createdAt)}</time>
    {event === 'requested' && canGrant && channelId && <button className="admin-button admin-button-secondary"
      disabled={grant.isPending || grant.isSuccess} onClick={() => grant.mutate()} type="button">
      {t('channelAccess.grant')}
    </button>}
    <FormError>
      {grant.error ? formErrorMessage(grant.error, t('forms.actionFailed', { ns: 'common' })) : undefined}
    </FormError>
  </div>
}
