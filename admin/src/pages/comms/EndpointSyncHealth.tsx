import { useTranslation } from 'react-i18next'
import type { CommsEndpoint } from '@nessie/schemas'

import { useOpenMailSettings } from '../../components/features/connected-mail/useOpenMailSettings'
import { formatRelativeTime } from '../../i18n/formatters'
import { useSyncCommsEndpoint } from '../../facades/comms/hooks'

export const EndpointHealthLabel = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('comms')
  if (!endpoint.canManage || endpoint.syncHealthCode === 'healthy') return null
  return (
    <div className="mt-1 text-xs text-[color:var(--warning-text)]">
      {t(`accounts.syncHealth.status.${endpoint.syncHealthCode}`)}
    </div>
  )
}

export const EndpointSyncHealth = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t, i18n } = useTranslation('comms')
  const openMailSettings = useOpenMailSettings()
  const sync = useSyncCommsEndpoint()
  if (!endpoint.canManage && !endpoint.canSync) return null

  const code = endpoint.syncHealthCode
  const mailboxConnectionId = endpoint.mailboxConnectionId
  const help = code === 'healthy' ? null : t(`accounts.syncHealth.help.${code}`)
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
