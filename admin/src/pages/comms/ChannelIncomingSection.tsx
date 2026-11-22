import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { CommsEndpoint } from '@nessie/schemas'

import { useOpenMailSettings } from '../../components/features/connected-mail/useOpenMailSettings'
import { isMetaProvider, providerName } from '../../components/features/comms/provider-names'
import { formatRelativeTime } from '../../i18n/formatters'
import { useSyncCommsEndpoint } from '../../facades/comms/hooks'

/** Whether messages are still arriving: the one line a channel list row adds for its managers. */
export const EndpointHealthLabel = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('comms')
  if (!endpoint.canManage || endpoint.syncHealthCode === 'healthy') return null
  // A Meta WhatsApp number's state line says all its health would; a shared Gmail's says it needs reconnecting.
  if (endpoint.connection && !isMetaProvider(endpoint.provider)
    && (endpoint.provider === 'whatsapp' || endpoint.connection.status !== 'active')) return null
  if (isMetaProvider(endpoint.provider)) {
    // The channel's own state already says "Needs reconnecting" and
    // "Disconnected"; the health line never repeats it.
    if (endpoint.status === 'disconnected' || endpoint.syncHealthCode === 'provider_needs_reauthorization') return null
    return (
      <div className="mt-1 text-xs text-[color:var(--warning-text)]">
        {t(`accounts.metaHealth.status.${endpoint.syncHealthCode}`, { provider: providerName(t, endpoint.provider) })}
      </div>
    )
  }
  return (
    <div className="mt-1 text-xs text-[color:var(--warning-text)]">
      {t(`accounts.syncHealth.status.${endpoint.syncHealthCode}`)}
    </div>
  )
}

const EmailIncomingSection = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t, i18n } = useTranslation('comms')
  const openMailSettings = useOpenMailSettings()
  const sync = useSyncCommsEndpoint()
  const code = endpoint.syncHealthCode
  const mailboxConnectionId = endpoint.mailboxConnectionId
  // A shared Gmail that lost its owner's access explains its remedy in the notice above.
  const help = code === 'healthy' || endpoint.connection?.status === 'needs_reauthorization'
    ? null : t(`accounts.syncHealth.help.${code}`)
  const runSync = async () => {
    try {
      await sync.mutateAsync(endpoint.id)
    } catch {
      // The mutation's isError state renders the refusal beside this control.
    }
  }
  return (
    <section aria-label={t('accounts.syncHealth.title')} className="space-y-2 border-t border-[color:var(--sep)] py-4">
      <h3 className="text-sm font-semibold text-[color:var(--tx)]">{t('accounts.syncHealth.title')}</h3>
      <p className="text-sm text-[color:var(--tx)]" role="status">
        {t(`accounts.syncHealth.status.${code}`)}
      </p>
      {help ? <p className="text-sm text-[color:var(--tx3)]">{help}</p> : null}
      {endpoint.lastSyncedAt ? (
        <p className="text-xs text-[color:var(--tx3)]">
          {t('accounts.syncHealth.lastCompleted', {
            time: formatRelativeTime(endpoint.lastSyncedAt, i18n.language),
          })}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2 pt-1">
        {endpoint.canSync ? (
          <button className="admin-button admin-button-secondary admin-button-compact" disabled={sync.isPending} onClick={() => void runSync()} type="button">
            {sync.isPending ? t('sync.running') : t('accounts.syncHealth.syncNow')}
          </button>
        ) : null}
        {code === 'provider_needs_reauthorization' && endpoint.canManage && mailboxConnectionId ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => openMailSettings({ id: mailboxConnectionId, scope: 'shared', source: 'mailbox' })}
            type="button"
          >
            {t('accounts.syncHealth.openMailboxSettings')}
          </button>
        ) : null}
      </div>
      {sync.isError ? <p role="alert" className="text-sm text-[color:var(--danger-text)]">{t('sync.error')}</p> : null}
    </section>
  )
}

/**
 * The remedy a Facebook or Instagram channel offers for its state. Reconnecting
 * is the notice's above this section, and the channel's own page never shows
 * it twice; a disconnected channel is reconnected from here.
 */
type MetaRemedy = 'import' | 'retry' | 'reconnect' | null

const metaRemedy = (endpoint: CommsEndpoint, canReconnect: boolean): MetaRemedy => {
  if (endpoint.status === 'disconnected') return canReconnect ? 'reconnect' : null
  switch (endpoint.syncHealthCode) {
    case 'healthy': return endpoint.canSync ? 'import' : null
    case 'not_synced':
    case 'temporarily_unavailable':
    case 'monitor_needs_reauthorization': return endpoint.canSync ? 'retry' : null
    default: return null
  }
}

const MetaIncomingSection = ({
  canReconnect,
  endpoint,
  onReconnect,
  reconnecting,
}: {
  canReconnect: boolean
  endpoint: CommsEndpoint
  onReconnect: () => void
  reconnecting: boolean
}) => {
  const { t, i18n } = useTranslation('comms')
  const sync = useSyncCommsEndpoint()
  const provider = providerName(t, endpoint.provider)
  const disconnected = endpoint.status === 'disconnected'
  const statusKey = disconnected ? 'disconnected' : endpoint.syncHealthCode
  const remedy = metaRemedy(endpoint, canReconnect)
  const lastChecked = endpoint.connection?.lastVerifiedAt ?? null
  const runSync = async () => {
    try {
      await sync.mutateAsync(endpoint.id)
    } catch {
      // The mutation's isError state renders the refusal beside this control.
    }
  }
  return (
    <section aria-label={t('accounts.metaHealth.title')} className="space-y-2 border-t border-[color:var(--sep)] py-4">
      <h3 className="text-sm font-semibold text-[color:var(--tx)]">{t('accounts.metaHealth.title')}</h3>
      <p className="text-sm text-[color:var(--tx)]" role="status">
        {t(`accounts.metaHealth.status.${statusKey}`, { provider })}
      </p>
      {statusKey === 'healthy' ? null : (
        <p className="text-sm text-[color:var(--tx3)]">{t(`accounts.metaHealth.help.${statusKey}`, { provider })}</p>
      )}
      {lastChecked && !disconnected ? (
        <p className="text-xs text-[color:var(--tx3)]">
          {t('accounts.metaHealth.lastChecked', { time: formatRelativeTime(lastChecked, i18n.language) })}
        </p>
      ) : null}
      {remedy ? (
        <div className="flex flex-wrap gap-2 pt-1">
          {remedy === 'reconnect' ? (
            <button className="admin-button admin-button-secondary admin-button-compact" disabled={reconnecting} onClick={onReconnect} type="button">
              {reconnecting ? t('accounts.add.metaOpening') : t('accounts.meta.reconnect')}
            </button>
          ) : (
            <button className="admin-button admin-button-secondary admin-button-compact" disabled={sync.isPending} onClick={() => void runSync()} type="button">
              {sync.isPending ? t('sync.running') : t(remedy === 'retry' ? 'accounts.metaHealth.retry' : 'accounts.metaHealth.import')}
            </button>
          )}
        </div>
      ) : null}
      {sync.isError ? (
        <p role="alert" className="text-sm text-[color:var(--danger-text)]">
          {sync.error instanceof ApiClientError && sync.error.code === 'CONNECTION_NOT_ACTIVE'
            ? t('accounts.metaHealth.reconnectFirst') : t('sync.error')}
        </p>
      ) : null}
    </section>
  )
}

/** Incoming messages: the channel's health, when it last worked, and the one remedy it needs. */
export const ChannelIncomingSection = ({
  canReconnect = false,
  endpoint,
  onReconnect = () => undefined,
  reconnecting = false,
}: {
  canReconnect?: boolean
  endpoint: CommsEndpoint
  onReconnect?: () => void
  reconnecting?: boolean
}) => {
  if (!endpoint.canManage && !endpoint.canSync) return null
  if (!isMetaProvider(endpoint.provider)) return <EmailIncomingSection endpoint={endpoint} />
  return (
    <MetaIncomingSection
      canReconnect={canReconnect}
      endpoint={endpoint}
      onReconnect={onReconnect}
      reconnecting={reconnecting}
    />
  )
}
