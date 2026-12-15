import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCloudBrowserConnections, useDisconnectCloudBrowser } from '../../facades/browser-cloud/hooks'
import { CloudBrowserConnectionForm } from '../../components/features/browser-cloud/CloudBrowserConnectionForm'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { ConfirmMutationDialog } from '../../components/shared/ConfirmMutationDialog'
import { FormError } from '../../components/shared/FormActions'

/** Reachable from Super users; every credential API independently requires a human superuser. */
export const CloudBrowserSettingsPage = () => {
  const { t } = useTranslation('browserCloud')
  const connections = useCloudBrowserConnections()
  const disconnect = useDisconnectCloudBrowser()
  const [confirming, setConfirming] = useState(false)
  const connection = connections.data?.connections.find((row) => row.scope === 'platform')
  const connected = connection?.status === 'active'
  return (
    <SettingsPanel title={t('platform.title')}>
      <section className="admin-card p-4">
        <p className="text-sm text-[color:var(--tx2)]">{t('platform.operatorHelp')}</p>
        {connections.isLoading ? (
          <p className="mt-3">{t('cloud.loading')}</p>
        ) : connections.isError ? (
          <FormError>{t('cloud.accountsLoadFailed')}</FormError>
        ) : (
          <>
            <p className="mt-3 font-semibold">
              {t(
                connected
                  ? 'cloud.connected'
                  : connection?.status === 'needs_attention'
                    ? 'cloud.needsAttention'
                    : 'cloud.disconnected',
              )}
            </p>
            {connection ? (
              <p className="mt-2 text-sm text-[color:var(--tx2)]">
                {t('platform.usageStatus', {
                  running: connection.liveSessions,
                  pending: connection.pendingBillingSessions,
                  review: connection.reconciliationSessions,
                })}
              </p>
            ) : null}
            <p className="mt-3 text-sm text-[color:var(--tx2)]">{t('platform.billingHelp')}</p>
            <a
              className="admin-link mt-2 inline-block"
              href={connections.data?.billingAdministrationUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('platform.manageTariff')}
            </a>
            <CloudBrowserConnectionForm
              key={`${connection?.id}:${connection?.projectId}`}
              initialProjectId={connection?.projectId ?? ''}
              blurb={t('platform.keyHelp')}
              connected={connected}
              reconnect={Boolean(connection) && !connected}
            />
            {connection && connection.status !== 'disabled' ? (
              <button
                className="admin-button admin-button-danger mt-4"
                type="button"
                onClick={() => setConfirming(true)}
              >
                {t('cloud.disconnect')}
              </button>
            ) : null}
          </>
        )}
      </section>
      <ConfirmMutationDialog
        open={confirming}
        title={t('cloud.disconnectTitle')}
        body={t('platform.disconnectWarning')}
        confirmLabel={t('cloud.disconnect')}
        errorFallback={t('cloud.disconnectFailed')}
        mutation={disconnect}
        variables={connection?.id ?? null}
        onClose={() => setConfirming(false)}
      />
    </SettingsPanel>
  )
}
