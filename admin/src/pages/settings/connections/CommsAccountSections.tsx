import { useState } from 'react'
import { useNavigate } from 'react-router-dom'

import type { CommsConnectionSummary } from '../../../lib/api-client'
import { connectionAnchorId } from '../../../lib/connection-anchor'
import { Switch } from '../../../components/primitives/Switch'
import { ConfirmDialog } from '../../../components/shared/ConfirmDialog'
import { FormError } from '../../../components/shared/FormActions'
import { KeyValueList } from '../../../components/shared/KeyValueList'
import { Section } from '../../../components/shared/PageBody'
import { QueryState } from '../../../components/shared/QueryState'
import { Row, RowList } from '../../../components/shared/RowList'
import {
  useCommsConnection,
  useDeleteCommsData,
  useDisconnectCommsConnection,
  useResyncCommsConnection,
  useStartCommsConnection,
  useUpdateCommsResources,
} from '../../../facades/connections/hooks'
import { useSendGrants } from '../../../facades/gmail/hooks'
import { AddSendAuthorization } from './AddSendAuthorization'
import { ConnectionPermissions } from './ConnectionPermissions'
import { PROVIDER_LABEL } from './connection-tabs'
import { SendAuthorizationSection } from './SendAuthorizationSection'

/**
 * A Google, Microsoft or Slack account's own sections on its page (plan §8.2):
 * status and data (open, resync, sign in again, disconnect, delete imported
 * data), Permissions, Acting on your behalf, and the channels and labels it
 * includes. Flat sections under the page's one header; Disconnect and Delete
 * imported data stay two acts, because only one of them removes what was
 * imported.
 */

const formatDate = (iso: string | null): string => (iso ? new Date(iso).toLocaleString() : 'Never')

type PendingAction = 'delete' | 'disconnect' | null

const errorText = (cause: unknown, fallback: string): string =>
  cause instanceof Error ? cause.message : fallback

/** How many of the channels and labels an import found are included, in words. */
const includedSentence = (included: number, found: number): string => {
  if (found === 1) return included === 1 ? 'The one found is included' : 'The one found is not included'
  if (included === found) return `All ${found} are included`
  if (included === 0) return `None of the ${found} are included`
  return `${included} of ${found} are included`
}

export const CommsAccountSections = ({ connection }: { connection: CommsConnectionSummary }) => {
  const navigate = useNavigate()
  const detail = useCommsConnection(connection.id)
  const sendGrants = useSendGrants()
  const updateResources = useUpdateCommsResources()
  const resync = useResyncCommsConnection()
  const disconnect = useDisconnectCommsConnection()
  const deleteData = useDeleteCommsData()
  const start = useStartCommsConnection()
  const [pendingAction, setPendingAction] = useState<PendingAction>(null)
  const [error, setError] = useState<string | null>(null)

  const isDisconnected = connection.status === 'disconnected'
  const providerLabel = PROVIDER_LABEL[connection.provider]
  const isGoogle = connection.provider === 'google'
  const gmailReadAvailable = detail.data?.capabilities.some((capability) =>
    capability.id === 'gmail.read' && capability.granted && !capability.blocked) === true

  const signInAgain = async () => {
    setError(null)
    try {
      const result = await start.mutateAsync({ connectionId: connection.id, provider: connection.provider })
      window.location.assign(result.authorizeUrl)
    } catch (cause) {
      setError(errorText(cause, `${providerLabel} could not start the sign-in. Try again.`))
    }
  }

  const keyValueItems = [
    {
      label: 'Imported history',
      value: connection.initialSyncCompletedAt
        ? `Imported ${formatDate(connection.initialSyncCompletedAt)}`
        : 'Import pending',
    },
    { label: 'Last successful sync', value: formatDate(connection.lastSuccessfulSyncAt) },
    // Nothing to count until the first import finds a channel or label; the
    // section below says so in words, so the figure only appears once it means
    // something.
    ...(connection.resourceCount > 0
      ? [{
        label: 'Channels and labels',
        value: includedSentence(connection.syncedResourceCount, connection.resourceCount),
      }]
      : []),
  ]

  return (
    <div className="grid gap-8" id={connectionAnchorId(connection.id)}>
      <Section title="Status and data">
        <div className="flex flex-wrap gap-2">
          {isGoogle && connection.status === 'active' && gmailReadAvailable ? (
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              onClick={() => void navigate(`/mail/gmail/${encodeURIComponent(connection.id)}`)}
              type="button"
            >
              Open mail
            </button>
          ) : null}
          {connection.status !== 'active' ? (
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={start.isPending}
              onClick={() => void signInAgain()}
              type="button"
            >
              Sign in to {providerLabel} again
            </button>
          ) : null}
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={isDisconnected || resync.isPending}
            onClick={() => {
              setError(null)
              resync.mutate(connection.id, { onError: (cause) => setError(errorText(cause, 'Could not resync.')) })
            }}
            type="button"
          >
            {resync.isPending ? 'Resyncing…' : 'Resync'}
          </button>
          <button
            className="admin-button admin-button-secondary admin-button-danger admin-button-compact"
            disabled={isDisconnected || disconnect.isPending}
            onClick={() => setPendingAction('disconnect')}
            type="button"
          >
            Disconnect
          </button>
          <button
            className="admin-button admin-button-secondary admin-button-danger admin-button-compact"
            disabled={deleteData.isPending}
            onClick={() => setPendingAction('delete')}
            type="button"
          >
            Delete imported data
          </button>
        </div>
        <KeyValueList items={keyValueItems} layout="grid" />
        {/* Raw scope strings answer no question once the readable capability
            rows exist; they stay only for a provider with no catalog. */}
        {!isGoogle && connection.grantedScopes.length > 0 ? (
          <p className="break-words text-[11px] text-[color:var(--tx3)]">{connection.grantedScopes.join(', ')}</p>
        ) : null}
        <FormError>{error}</FormError>
      </Section>

      {isGoogle && detail.data ? (
        <>
          {detail.data.capabilities.length > 0 ? (
            <Section
              description={'What an agent can do with this account. Each permission is asked for '
                + 'separately, so you can add one later without reconnecting.'}
              title="Permissions"
            >
              <ConnectionPermissions capabilities={detail.data.capabilities} connection={connection} />
            </Section>
          ) : null}
          <Section title="Acting on your behalf">
            <SendAuthorizationSection connectionId={connection.id} />
            <AddSendAuthorization connection={connection} existing={sendGrants.data?.grants ?? []} />
          </Section>
        </>
      ) : null}

      <Section title="Included channels and labels">
        <QueryState
          emptyLabel="Nothing discovered yet. Resync once the first import has finished."
          errorLabel="Could not load what it includes."
          isEmpty={(detail.data?.resources.length ?? 0) === 0}
          loadingLabel="Loading…"
          query={detail}
        >
          {() => (
            <RowList label={`${providerLabel} channels and labels`}>
              {(detail.data?.resources ?? []).map((resource) => (
                <Row
                  key={resource.id}
                  subtitle={resource.resourceType + (resource.visibility ? ` · ${resource.visibility}` : '')}
                  title={resource.name ?? resource.externalId}
                  trailing={(
                    <Switch
                      checked={resource.syncEnabled}
                      disabled={updateResources.isPending || !resource.userHasAccess}
                      label={`Include ${resource.name ?? resource.externalId}`}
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

      <ConfirmDialog
        body={pendingAction === 'disconnect'
          ? `${providerLabel} stops syncing until you reconnect it. What was imported stays until you delete it.`
          : 'Everything imported from this account is permanently removed.'}
        confirmLabel={pendingAction === 'disconnect' ? 'Disconnect' : 'Delete imported data'}
        destructive
        onCancel={() => setPendingAction(null)}
        onConfirm={() => {
          const onError = (cause: unknown) => setError(errorText(cause, 'That did not work. Try again.'))
          if (pendingAction === 'disconnect') disconnect.mutate(connection.id, { onError })
          if (pendingAction === 'delete') deleteData.mutate(connection.id, { onError })
          setPendingAction(null)
        }}
        open={pendingAction !== null}
        title={pendingAction === 'disconnect' ? `Disconnect ${providerLabel}?` : 'Delete imported data?'}
      />
    </div>
  )
}
