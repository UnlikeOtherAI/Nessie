import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import i18n from '../../../i18n/i18n'
import { useNavigate } from 'react-router-dom'
import type {
  CommsConnectionSummary,
  CommsConnectionStatus,
  CommsProvider,
} from '../../../lib/api-client'
import { connectionAnchorId } from '../../../lib/connection-anchor'
import { Pill, type PillTone } from '../../../components/primitives/Pill'
import { Switch } from '../../../components/primitives/Switch'
import { Card } from '../../../components/shared/Card'
import { ConfirmDialog } from '../../../components/shared/ConfirmDialog'
import { KeyValueList } from '../../../components/shared/KeyValueList'
import { QueryState } from '../../../components/shared/QueryState'
import { Row, RowList } from '../../../components/shared/RowList'
import {
  useCommsConnection,
  useDeleteCommsData,
  useDisconnectCommsConnection,
  useResyncCommsConnection,
  useUpdateCommsResources,
} from '../../../facades/connections/hooks'
import { useSendGrants } from '../../../facades/gmail/hooks'
import { ConnectionPermissions } from './ConnectionPermissions'
import { AddSendAuthorization } from './AddSendAuthorization'

export const PROVIDER_LABEL: Record<CommsProvider, string> = {
  slack: 'Slack',
  google: 'Google',
  microsoft: 'Microsoft',
}

export const CONNECTION_STATUS_KEYS: Record<CommsConnectionStatus, string> = {
  active: 'active', needs_reauthorization: 'needs_reauthorization', disconnected: 'disconnected', error: 'error',
}

export const STATUS_TONE: Record<CommsConnectionStatus, PillTone> = {
  active: 'success',
  needs_reauthorization: 'warning',
  disconnected: 'muted',
  error: 'danger',
}

const formatDate = (iso: string | null, never: string): string =>
  iso ? new Date(iso).toLocaleString(i18n.resolvedLanguage ?? i18n.language) : never

type PendingAction = 'delete' | 'disconnect' | null

export const ConnectionCard = ({
  connection,
  heading = true,
}: {
  connection: CommsConnectionSummary
  /**
   * Withheld on the connection's own screen, where `ScreenHeader` already
   * names the provider, its status and the account — the card would repeat
   * all three one heading below the screen's own.
   */
  heading?: boolean
}) => {
  const { t } = useTranslation('settingsConnections')
  const [expanded, setExpanded] = useState(false)
  const [pendingAction, setPendingAction] = useState<PendingAction>(null)
  // Permissions are the primary thing a person comes here to change, so a
  // provider with a capability catalog loads its detail without expanding.
  const hasCapabilityCatalog = connection.provider === 'google'
  const detail = useCommsConnection(
    expanded || hasCapabilityCatalog ? connection.id : null,
  )
  const sendGrants = useSendGrants()
  const updateResources = useUpdateCommsResources()
  const resync = useResyncCommsConnection()
  const disconnect = useDisconnectCommsConnection()
  const deleteData = useDeleteCommsData()
  const navigate = useNavigate()

  const isDisconnected = connection.status === 'disconnected'
  const providerLabel = PROVIDER_LABEL[connection.provider]
  const gmailReadAvailable = detail.data?.capabilities.some((capability) =>
    capability.id === 'gmail.read' && capability.granted && !capability.blocked,
  ) === true

  const keyValueItems = [
    {
      label: t('card.importedHistory'),
      value: connection.initialSyncCompletedAt
        ? t('card.importedAt', { date: formatDate(connection.initialSyncCompletedAt, t('card.never')) })
        : t('card.importPending'),
    },
    { label: t('card.lastSync'), value: formatDate(connection.lastSuccessfulSyncAt, t('card.never')) },
    {
      label: t('card.grantedPermissions'),
      value: connection.grantedScopes.length > 0
        ? t('card.scopes', { count: connection.grantedScopes.length })
        : t('card.noneReported'),
    },
    {
      label: t('card.includedResources'),
      value: t('card.resourceCount', { synced: connection.syncedResourceCount, total: connection.resourceCount }),
    },
  ]

  return (
    <Card as="section" id={connectionAnchorId(connection.id)}>
      <div className={[
        'flex flex-wrap items-start gap-3',
        heading ? 'justify-between' : 'justify-end',
      ].join(' ')}>
        {heading ? (
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-[color:var(--tx)]">{providerLabel}</h2>
              <Pill
                className="font-semibold"
                radius="chip"
                size="sm"
                tone={STATUS_TONE[connection.status]}
                uppercase={false}
              >
                {t(`card.status.${CONNECTION_STATUS_KEYS[connection.status]}`)}
              </Pill>
            </div>
            <div className="mt-1 truncate text-xs text-[color:var(--tx3)]">
              {connection.externalUserId} · {t('card.team', { id: connection.externalTenantId })}
            </div>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {connection.provider === 'google' && connection.status === 'active' && gmailReadAvailable ? (
            <button
              className="admin-button admin-button-secondary"
              onClick={() => navigate(`/mail/gmail/${encodeURIComponent(connection.id)}`)}
              type="button"
            >
              {t('card.openMail')}
            </button>
          ) : null}
          <button
            className="admin-button admin-button-secondary"
            disabled={isDisconnected || resync.isPending}
            onClick={() => resync.mutate(connection.id)}
            type="button"
          >
            {resync.isPending ? t('card.resyncing') : t('card.resync')}
          </button>
          <button
            className="admin-button admin-button-secondary admin-button-danger"
            disabled={isDisconnected || disconnect.isPending}
            onClick={() => setPendingAction('disconnect')}
            type="button"
          >
            {t('card.disconnect')}
          </button>
          <button
            className="admin-button admin-button-secondary admin-button-danger"
            disabled={deleteData.isPending}
            onClick={() => setPendingAction('delete')}
            type="button"
          >
            {t('card.deleteImported')}
          </button>
        </div>
      </div>

      <div className="mt-3">
        <KeyValueList items={keyValueItems} layout="grid" />
      </div>

      {/* Raw scope strings answer no question once the readable capability
          rows exist; they stay only for a provider with no catalog. */}
      {!hasCapabilityCatalog && connection.grantedScopes.length > 0 ? (
        <p className="mt-2 break-words text-[11px] text-[color:var(--tx3)]">
          {connection.grantedScopes.join(', ')}
        </p>
      ) : null}

      {hasCapabilityCatalog && detail.data ? (
        <>
          <ConnectionPermissions
            capabilities={detail.data.capabilities}
            connection={connection}
          />
          {/* Standing consent belongs under the account it is about, not as a
              floating page section: a grant is per mailbox. */}
          <AddSendAuthorization
            connection={connection}
            existing={sendGrants.data?.grants ?? []}
          />
        </>
      ) : null}

      <button
        className="mt-3 text-xs font-semibold text-[color:var(--accent)]"
        onClick={() => setExpanded((value) => !value)}
        type="button"
      >
        {expanded ? t('card.hideChannels') : t('card.manageChannels')}
      </button>

      {expanded ? (
        <div className="mt-2">
          <QueryState
            emptyLabel={t('card.resourcesEmpty')}
            errorLabel={t('card.resourcesError')}
            isEmpty={(detail.data?.resources.length ?? 0) === 0}
            loadingLabel={t('card.resourcesLoading')}
            query={detail}
          >
            {() => (
              <RowList label={t('card.resourcesLabel', { provider: providerLabel })}>
                {(detail.data?.resources ?? []).map((resource) => (
                  <Row
                    key={resource.id}
                    subtitle={
                      resource.resourceType
                      + (resource.visibility ? ` · ${resource.visibility}` : '')
                    }
                    title={resource.name ?? resource.externalId}
                    trailing={
                      <Switch
                        checked={resource.syncEnabled}
                        disabled={updateResources.isPending || !resource.userHasAccess}
                        label={t('card.includeResource', { resource: resource.name ?? resource.externalId })}
                        onChange={(next) =>
                          updateResources.mutate({
                            id: connection.id,
                            resources: [{ resourceId: resource.id, syncEnabled: next }],
                          })}
                      />
                    }
                  />
                ))}
              </RowList>
            )}
          </QueryState>
        </div>
      ) : null}

      <ConfirmDialog
        body={
          pendingAction === 'disconnect'
            ? t('card.disconnectBody', { provider: providerLabel })
            : pendingAction === 'delete'
              ? t('card.deleteBody')
              : undefined
        }
        confirmLabel={
          pendingAction === 'disconnect' ? t('card.disconnect') : t('card.deleteImported')
        }
        destructive
        onCancel={() => setPendingAction(null)}
        onConfirm={() => {
          if (pendingAction === 'disconnect') disconnect.mutate(connection.id)
          if (pendingAction === 'delete') deleteData.mutate(connection.id)
          setPendingAction(null)
        }}
        open={pendingAction !== null}
        title={
          pendingAction === 'disconnect'
            ? t('card.disconnectTitle', { provider: providerLabel })
            : t('card.deleteTitle')
        }
      />
    </Card>
  )
}
