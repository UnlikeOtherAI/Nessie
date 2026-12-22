import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useState } from 'react'

import { useTranslation } from 'react-i18next'

import type { CommsConnectionSummary } from '../../../lib/api-client'
import { Button } from '../../../components/primitives/Button'
import { Switch } from '../../../components/primitives/Switch'
import { ConfirmMutationDialog } from '../../../components/shared/ConfirmMutationDialog'
import { FormError } from '../../../components/shared/FormActions'
import { KeyValueList } from '../../../components/shared/KeyValueList'
import { Section } from '../../../components/shared/PageBody'
import { QueryState } from '../../../components/shared/QueryState'
import { Row, RowList } from '../../../components/shared/RowList'
import { useAuthorizeCommsConnection } from '../../../facades/connections/authorization'
import {
  useCommsConnection,
  useDeleteCommsData,
  useDisconnectCommsConnection,
  useResyncCommsConnection,
  useUpdateCommsResources,
} from '../../../facades/connections/hooks'
import { useSendGrants } from '../../../facades/gmail/hooks'
import { AddSendAuthorization } from './AddSendAuthorization'
import { ConnectionPermissions } from './ConnectionPermissions'
import { PROVIDER_LABEL } from '../../../facades/connections/connection-tabs'
import { SendAuthorizationSection } from './SendAuthorizationSection'

/**
 * A Google, Microsoft or Slack account's own sections on its page (plan §8.2):
 * status and data (open, resync, sign in again, disconnect, delete imported
 * data), Permissions, Calendar assistance, and the channels and labels it
 * includes. Flat sections under the page's one header; Disconnect and Delete
 * imported data stay two acts, because only one of them removes what was
 * imported.
 */

const formatDate = (iso: string | null, locale: string): string =>
  iso ? new Date(iso).toLocaleString(locale) : 'Never'

type PendingAction = 'delete' | 'disconnect' | null

const errorText = (cause: unknown, fallback: string): string =>
  cause instanceof Error ? cause.message : fallback

/** How many of the channels and labels an import found are included, in words. */
export const useCommsAccount = (connection: CommsConnectionSummary) => {
  const { t, i18n } = useTranslation('settingsConnections')
  const navigate = useOpenRoute()
  const detail = useCommsConnection(connection.id)
  const sendGrants = useSendGrants()
  const updateResources = useUpdateCommsResources()
  const resync = useResyncCommsConnection()
  const disconnect = useDisconnectCommsConnection()
  const deleteData = useDeleteCommsData()
  const start = useAuthorizeCommsConnection()
  const [pendingAction, setPendingAction] = useState<PendingAction>(null)
  const [error, setError] = useState<string | null>(null)

  const isDisconnected = connection.status === 'disconnected'
  const providerLabel = PROVIDER_LABEL[connection.provider]
  const isGoogle = connection.provider === 'google'
  // Google and Microsoft each have a capability catalog; Slack has none.
  const hasCatalog = isGoogle || connection.provider === 'microsoft'
  const gmailReadAvailable = detail.data?.capabilities.some((capability) =>
    capability.id === 'gmail.read' && capability.granted && !capability.blocked) === true

  const calendarWriteAvailable = connection.status === 'active' && detail.data?.capabilities.some((capability) =>
    capability.id === 'calendar.write' && capability.granted && !capability.blocked) === true
  const hasStandingGrant = sendGrants.data?.grants.some((grant) => grant.connectionId === connection.id) === true

  const signInAgain = async () => {
    setError(null)
    try {
      await start.authorize({ connectionId: connection.id, provider: connection.provider })
    } catch (cause) {
      setError(errorText(cause, t('permissions.requestError')))
    }
  }

  const keyValueItems = [
    {
      label: t('card.importedHistory'),
      value: connection.initialSyncCompletedAt
        ? t('card.importedAt', { date: formatDate(connection.initialSyncCompletedAt, i18n.resolvedLanguage ?? 'en-GB') })
        : t('card.importPending'),
    },
    {
      label: t('card.lastSync'),
      value: connection.lastSuccessfulSyncAt
        ? formatDate(connection.lastSuccessfulSyncAt, i18n.resolvedLanguage ?? 'en-GB')
        : t('card.never'),
    },
    // Nothing to count until the first import finds a channel or label; the
    // section below says so in words, so the figure only appears once it means
    // something.
    ...(connection.resourceCount > 0
      ? [{
        label: t('card.includedResources'),
        value: connection.resourceCount === 1
          ? connection.syncedResourceCount === 1 ? t('card.resourcesOneIncluded') : t('card.resourcesOneExcluded')
          : connection.syncedResourceCount === connection.resourceCount
            ? t('card.resourcesAllIncluded', { count: connection.resourceCount })
            : connection.syncedResourceCount === 0
              ? t('card.resourcesNoneIncluded', { count: connection.resourceCount })
              : t('card.resourcesSomeIncluded', {
                included: connection.syncedResourceCount,
                total: connection.resourceCount,
              }),
      }]
      : []),
  ]

  return {
    t, navigate, detail, sendGrants, updateResources, resync, disconnect, deleteData, start, pendingAction,
    setPendingAction, error, setError, isDisconnected, providerLabel, isGoogle, hasCatalog, gmailReadAvailable,
    calendarWriteAvailable, hasStandingGrant, signInAgain, keyValueItems
  }
}

export const CommsAccountSections = ({ connection }: { connection: CommsConnectionSummary }) => {
  const {
    t, navigate, detail, sendGrants, updateResources, resync, disconnect, deleteData, start, pendingAction,
    setPendingAction, error, setError, isDisconnected, providerLabel, isGoogle, hasCatalog, gmailReadAvailable,
    calendarWriteAvailable, hasStandingGrant, signInAgain, keyValueItems
  } = useCommsAccount(connection)
  return (
    <div className="grid gap-8">
      <Section title={t('card.statusData')}>
        {/* Why this account has no Edit: its name, address and sign-in are its provider's. */}
        {connection.provider === 'google' || connection.provider === 'microsoft' ? (
          <p className="pb-3 text-sm text-[color:var(--tx2)]" data-testid="provider-managed">
            {t('card.providerManaged', { provider: providerLabel })}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {isGoogle && connection.status === 'active' && gmailReadAvailable ? (
            <Button compact onClick={() => void navigate(`/mail/gmail/${encodeURIComponent(connection.id)}`)}>
              {t('card.openMail')}
            </Button>
          ) : null}
          {connection.status !== 'active' ? (
            <Button compact disabled={start.isPending} onClick={() => void signInAgain()}>
              {t('card.signInAgain', { provider: providerLabel })}
            </Button>
          ) : null}
          <Button
            compact
            disabled={isDisconnected || resync.isPending}
            onClick={() => {
              setError(null)
              resync.mutate(connection.id, { onError: (cause) => setError(errorText(cause, 'Could not resync.')) })
            }}
          >
            {resync.isPending ? t('card.resyncing') : t('card.resync')}
          </Button>
          <Button
            className="admin-button-danger"
            compact
            disabled={isDisconnected || disconnect.isPending}
            onClick={() => setPendingAction('disconnect')}
          >
            {t('card.disconnect')}
          </Button>
          <Button
            className="admin-button-danger"
            compact
            disabled={deleteData.isPending}
            onClick={() => setPendingAction('delete')}
          >
            {t('card.deleteImported')}
          </Button>
        </div>
        <KeyValueList items={keyValueItems} layout="grid" />
        {/* Raw scope strings answer no question once the readable capability
            rows exist; they stay only for a provider with no catalog. */}
        {!hasCatalog && connection.grantedScopes.length > 0 ? (
          <p className="break-words text-[11px] text-[color:var(--tx3)]">{connection.grantedScopes.join(', ')}</p>
        ) : null}
        <FormError>{error}</FormError>
      </Section>

      {hasCatalog && detail.data && detail.data.capabilities.length > 0 ? (
        <Section
          description={t('permissions.description')}
          title={t('permissions.title')}
        >
          <div id={isGoogle ? 'google-mail-permissions' : undefined} tabIndex={-1}>
            <ConnectionPermissions capabilities={detail.data.capabilities} connection={connection} />
          </div>
        </Section>
      ) : null}
      {isGoogle && detail.data ? (
        <>
          {calendarWriteAvailable || hasStandingGrant ? <Section title={t('send.acting')}>
            <SendAuthorizationSection connectionId={connection.id} />
            {calendarWriteAvailable ? <AddSendAuthorization
              connection={connection} existing={sendGrants.data?.grants ?? []} /> : null}
          </Section> : null}
        </>
      ) : null}

      <Section title={t('card.includedResources')}>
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
                  subtitle={resource.resourceType + (resource.visibility ? ` · ${resource.visibility}` : '')}
                  title={resource.name ?? resource.externalId}
                  trailing={(
                    <Switch
                      checked={resource.syncEnabled}
                      disabled={updateResources.isPending || !resource.userHasAccess}
                      label={t('card.includeResource', { resource: resource.name ?? resource.externalId })}
                      onChange={(next) => updateResources.mutate(
                        { id: connection.id, resources: [{ resourceId: resource.id, syncEnabled: next }] },
                        { onError: (cause) => setError(errorText(cause, 'That did not save. Try again.')) },
                      )}
                    />
                  )}
                />
              ))}
            </RowList>
          )}
        </QueryState>
      </Section>

      <ConfirmMutationDialog
        body={pendingAction === 'disconnect'
          ? `${t('card.disconnectBody', { provider: providerLabel })} ${t('card.disconnectPreservesImported')}`
          : t('card.deleteBody')}
        confirmLabel={pendingAction === 'disconnect' ? t('card.disconnect') : t('card.deleteImported')}
        errorFallback="That did not work. Try again."
        mutation={pendingAction === 'disconnect' ? disconnect : deleteData}
        onClose={() => setPendingAction(null)}
        open={pendingAction !== null}
        title={pendingAction === 'disconnect'
          ? t('card.disconnectTitle', { provider: providerLabel })
          : t('card.deleteTitle')}
        variables={pendingAction ? connection.id : null}
      />
    </div>
  )
}
