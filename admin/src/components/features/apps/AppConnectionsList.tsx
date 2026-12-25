import { connectorAccountSlug } from '@nessie/schemas'
import { useState } from 'react'
import type { AppConnectionSummaryRecord, AppDetailRecord } from '@nessie/schemas'
import { AppAudienceDialog } from './AppAudienceDialog'
import { MandatoryAppSettings } from './MandatoryAppSettings'
import { Notice } from '../../primitives/Notice'
import { TabBar } from '../../primitives/TabBar'
import { Pill } from '../../primitives/Pill'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { EmptyState } from '../../shared/EmptyState'
import {
  type AppCapabilitiesRefreshResult,
  useDisconnectAppConnection,
  useSetAppToolset,
  useRefreshAppConnectionCapabilities,
} from '../../../facades/apps/connection-hooks'
import {
  connectionRecoveryActions,
  connectionConnectedLabel,
  connectionStatusPill,
} from './app-connection-presentation'
import { appCanBeRemoved, connectionsEmptyMessage } from './app-detail-view'
import { appText } from '../../../i18n/apps'

type RefreshFeedback =
  | { connectionId: string; kind: 'updated'; toolCount: number }
  | { connectionId: string; kind: 'unhealthy'; status: AppCapabilitiesRefreshResult['status'] }
  | { connectionId: string; kind: 'request_failed' }

export const refreshFailureCopy = (status: AppCapabilitiesRefreshResult['status']) => {
  switch (status) {
    case 'error':
    case 'expired':
      return appText('detail.capabilitiesRefreshReconnect')
    case 'disabled':
      return appText('detail.capabilitiesRefreshDisabled')
    case 'connecting':
      return appText('detail.capabilitiesStillConnecting')
    case 'connected':
      return null
  }
}

type AppConnectionsListProps = {
  app: AppDetailRecord
  onConnectAnother: () => void
  onReconnect: (connection: AppConnectionSummaryRecord) => void
  /**
   * Opens the confirmation for disconnecting every account at once. Offered
   * only when the caller may disconnect each one (`appCanBeRemoved`).
   */
  onRemoveAll?: () => void
  removing?: boolean
}

// The accounts this app is reachable through, and who each one works for.
// Never a token, a secret reference, or a masked variant of one — a member's
// only credential fact is that it is stored encrypted.
//
// `displayName` is already the server's wording for who the account works for,
// so each row says it once: the name, the status pill, and — only when there is
// one — how recently it was reached.
export const useAppAccounts = () => {
  const now = Date.now()
  const disconnect = useDisconnectAppConnection()
  const toolset = useSetAppToolset()
  const refreshCapabilities = useRefreshAppConnectionCapabilities()
  const [editingAudience, setEditingAudience] = useState<AppConnectionSummaryRecord | null>(null)
  const [disconnecting, setDisconnecting] = useState<AppConnectionSummaryRecord | null>(null)
  const [refreshFeedback, setRefreshFeedback] = useState<RefreshFeedback | null>(null)

  const closeDisconnect = () => {
    if (disconnect.isPending) return
    disconnect.reset()
    setDisconnecting(null)
  }

  const refreshAccount = (connection: AppConnectionSummaryRecord) => {
    setRefreshFeedback(null)
    refreshCapabilities.mutate(connection.id, {
      onSuccess: (result) => {
        setRefreshFeedback(
          result.status === 'connected'
            ? { connectionId: result.connectionId, kind: 'updated', toolCount: result.toolCount }
            : { connectionId: result.connectionId, kind: 'unhealthy', status: result.status },
        )
      },
      onError: () => setRefreshFeedback({ connectionId: connection.id, kind: 'request_failed' }),
    })
  }

  return { now, disconnect, toolset, refreshCapabilities, editingAudience, setEditingAudience, disconnecting,
    setDisconnecting, refreshFeedback, closeDisconnect, refreshAccount }
}

export const AppConnectionsList = ({
  app,
  onConnectAnother,
  onReconnect,
  onRemoveAll,
  removing = false,
}: AppConnectionsListProps) => {
  const { now, disconnect, toolset, refreshCapabilities, editingAudience, setEditingAudience, disconnecting,
    setDisconnecting, refreshFeedback, closeDisconnect, refreshAccount } = useAppAccounts()
  if (app.connections.length === 0) {
    return (
      <EmptyState>
        <div className="font-medium text-[color:var(--tx2)]">{connectionsEmptyMessage.title}</div>
        <p className="mt-1">{connectionsEmptyMessage.body}</p>
      </EmptyState>
    )
  }

  return (
    <div className="grid min-w-0 gap-3" data-testid="app-connections">
      <ul className="grid min-w-0 gap-2">
        {app.connections.map((connection) => {
          const pill = connectionStatusPill(connection.status)
          const connectedLabel = connectionConnectedLabel(connection, now)
          const recoveryActions = connectionRecoveryActions(connection)
          const refresh = refreshFeedback?.connectionId === connection.id ? refreshFeedback : null
          return (
            <li
              className={[
                'rounded-[var(--radius-md)] border border-[color:var(--sep)]',
                'min-w-0 bg-[color:var(--panel-soft)] px-4 py-3',
              ].join(' ')}
              key={connection.id}
            >
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-[color:var(--tx)]">
                  {connection.displayName}
                </span>
                <div className="flex max-w-full flex-wrap items-center justify-end gap-2">
                  <Pill title={pill.sentence} tone={pill.tone} uppercase={false}>{pill.label}</Pill>
                  {recoveryActions.includes('reconnect') ? (
                    <button
                      className="admin-button admin-button-secondary admin-button-compact"
                      data-testid={`app-reconnect-${connection.id}`}
                      onClick={() => onReconnect(connection)}
                      type="button"
                    >
                      {connection.status === 'connecting' ? appText('app.finishSetup') : appText('app.reconnect')}
                    </button>
                  ) : null}
                  {recoveryActions.includes('refresh_capabilities') ? (
                    <button
                      className="admin-button admin-button-secondary admin-button-compact"
                      data-testid={`app-refresh-capabilities-${connection.id}`}
                      disabled={refreshCapabilities.isPending}
                      onClick={() => refreshAccount(connection)}
                      type="button"
                    >
                      {refreshCapabilities.isPending ? appText('detail.refreshing') : appText('detail.refreshCapabilities')}
                    </button>
                  ) : null}
                  {connection.canDisconnect && !app.managedByIntegration
                    && connection.scopeType !== 'system' && connection.scopeType !== 'organization' && (
                    <button className="admin-button admin-button-secondary admin-button-compact" type="button"
                      onClick={() => setEditingAudience(connection)}>{appText('audience.edit')}</button>
                  )}
                  {connection.canDisconnect ? (
                    <button
                      className="admin-button admin-button-secondary admin-button-danger admin-button-compact"
                      data-testid={`app-disconnect-${connection.id}`}
                      onClick={() => {
                        disconnect.reset()
                        setDisconnecting(connection)
                      }}
                      type="button"
                    >
                      {appText('detail.disconnect')}
                    </button>
                  ) : null}
                </div>
              </div>
              {connection.fullToolset !== undefined && connection.canRefreshCapabilities
                && Boolean(connectorAccountSlug(app.id)) && (
                <div className="mt-2">
                  <TabBar ariaLabel={appText('nativeTools.tools')} role="radiogroup" size="sm"
                    items={[
                      { value: 'basic', label: appText('nativeTools.basic'), disabled: toolset.isPending },
                      { value: 'full', label: appText('nativeTools.full'), disabled: toolset.isPending },
                    ]}
                    onChange={mode => toolset.mutate({ id: connection.id, full: mode === 'full' })}
                    value={connection.fullToolset ? 'full' : 'basic'} />
                  {toolset.isError && toolset.variables?.id === connection.id && (
                    <p role="alert">{appText('nativeTools.failed')}</p>
                  )}
                </div>
              )}
              {connectedLabel ? (
                <div className="mt-1 text-xs text-[color:var(--tx3)]">{connectedLabel}</div>
              ) : null}
              {/* A switched-off account has no control here and none anywhere
                  else either — nothing in the product moves an install out of
                  `paused`. Saying so, and naming the one route that does work,
                  is the difference between a status and a dead end. */}
              {connection.status === 'disabled' ? (
                <div className="mt-1 text-xs text-[color:var(--tx3)]">
                  {appText('detail.switchedOffHelp')}
                </div>
              ) : null}
              {connection.errorMessage ? (
                <Notice className="mt-2" role="alert" size="sm" tone="danger">
                  {connection.errorMessage}
                </Notice>
              ) : null}
              {refresh?.kind === 'updated' ? (
                <div className="mt-2 text-xs text-[color:var(--tx2)]" role="status">
                  {appText('detail.capabilitiesUpdated', { count: refresh.toolCount })}
                </div>
              ) : null}
              {refresh?.kind === 'unhealthy' ? (
                <Notice className="mt-2" role="alert" size="sm" tone="danger">
                  {refreshFailureCopy(refresh.status)}
                </Notice>
              ) : null}
              {refresh?.kind === 'request_failed' ? (
                <Notice className="mt-2" role="alert" size="sm" tone="danger">
                  {appText('detail.refreshFailed')}
                </Notice>
              ) : null}
            </li>
          )
        })}
      </ul>
      {app.availableForNewConnections && !app.managedByIntegration && app.nessieApp !== 'builtin' && (
        <MandatoryAppSettings appId={app.id} />
      )}
      <div className="flex flex-wrap gap-2">
        {app.availableForNewConnections ? (
          <button
            className="admin-button admin-button-secondary"
            data-testid="app-connect-another"
            onClick={onConnectAnother}
            type="button"
          >
            {appText('detail.connectAnother')}
          </button>
        ) : null}
        {onRemoveAll && appCanBeRemoved(app) ? (
          <button
            className="admin-button admin-button-secondary admin-button-danger"
            data-testid="app-detail-remove"
            disabled={removing}
            onClick={onRemoveAll}
            type="button"
          >
            {removing ? appText('detail.removing') : appText('detail.removeAllAccounts')}
          </button>
        ) : null}
      </div>
      {editingAudience && (
        <AppAudienceDialog
          connection={editingAudience}
          key={editingAudience.id}
          onClose={() => setEditingAudience(null)}
        />
      )}
      <ConfirmDialog
        body={(
          <>
            <p>
              {appText('detail.disconnectBody')}
            </p>
            {disconnect.isError ? (
              <p className="mt-3 text-sm text-[color:var(--danger-text)]" role="alert">
                {appText('detail.disconnectError')}
              </p>
            ) : null}
          </>
        )}
        confirmLabel={disconnect.isPending ? appText('detail.disconnecting') : appText('detail.disconnect')}
        destructive
        onCancel={closeDisconnect}
        onConfirm={() => {
          if (!disconnecting) return
          disconnect.mutate(disconnecting.id, {
            onSuccess: () => setDisconnecting(null),
          })
        }}
        open={disconnecting !== null}
        pending={disconnect.isPending}
        title={appText('detail.disconnectTitle', { name: disconnecting?.displayName ?? appText('detail.thisAccount') })}
      />
    </div>
  )
}
