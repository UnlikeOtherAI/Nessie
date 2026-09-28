import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { CommsEndpoint } from '@nessie/schemas'
import { Switch } from '../../components/primitives/Switch'
import { useCommsMetaStatus, useSetCommsEndpointReplies } from '../../facades/comms/meta'

const repliesRefusal = (cause: unknown, enabled: boolean): string => {
  const code = cause instanceof ApiClientError ? cause.code : undefined
  if (code === 'ENDPOINT_DISCONNECTED') return 'accounts.replies.disconnected'
  if (code === 'CONNECTION_NOT_ACTIVE' || code === 'REPLY_UNAVAILABLE') return 'accounts.replies.unavailable'
  return enabled ? 'accounts.replies.enableError' : 'accounts.replies.disableError'
}

/**
 * Whether Nessie answers customers on a Facebook or Instagram channel. The
 * switch moves as soon as it is pressed and moves back, with the reason, if
 * the server refuses; while Facebook no longer accepts the channel's access
 * there is nothing to switch, and the section says why.
 */
export const ChannelRepliesSection = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('comms')
  const status = useCommsMetaStatus()
  const setReplies = useSetCommsEndpointReplies(endpoint.id)
  const [optimistic, setOptimistic] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  const needsReconnecting = endpoint.connection?.status !== 'active'
  const checked = optimistic ?? endpoint.repliesEnabled

  const change = async (enabled: boolean) => {
    setError('')
    setOptimistic(enabled)
    try {
      // Resolves once the channel list has been read again, so the switch
      // hands over to the server's answer without a flicker.
      await setReplies.mutateAsync(enabled)
    } catch (cause) {
      setError(t(repliesRefusal(cause, enabled)))
    } finally {
      setOptimistic(null)
    }
  }

  return (
    <section aria-labelledby="comms-channel-replies" className="space-y-2 border-t border-[color:var(--sep)] py-4">
      <h3 className="text-sm font-semibold text-[color:var(--tx)]" id="comms-channel-replies">{t('accounts.replies.title')}</h3>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-[color:var(--tx)]" id="comms-channel-replies-label">{t('accounts.replies.switch')}</span>
        <Switch
          checked={checked}
          disabled={needsReconnecting || setReplies.isPending}
          label={t('accounts.replies.switch')}
          onChange={(enabled) => void change(enabled)}
        />
      </div>
      {needsReconnecting ? (
        <p className="text-sm text-[color:var(--warning-text)]">{t('accounts.replies.reconnectFirst')}</p>
      ) : null}
      <p className="text-sm text-[color:var(--tx3)]">
        {t('accounts.replies.window')}
        {status.data?.humanAgentWindow ? ` ${t('accounts.replies.humanWindow')}` : ''}
      </p>
      {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </section>
  )
}
