import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  PROVIDER_LABEL,
  useBoardSourceConnections,
  useBoardSourceProviders,
  useDeleteConnection,
  useStartConnection,
  type BoardSourceConnectionRecord,
} from '../../../facades/board-sources/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { ConfirmDialog } from '../../../components/shared/ConfirmDialog'
import { EmptyState } from '../../../components/shared/EmptyState'
import { FormError } from '../../../components/shared/FormActions'
import { Pill } from '../../../components/primitives/Pill'

const STATUS: Record<BoardSourceConnectionRecord['status'], { tone: 'danger' | 'success' | 'warning'; key: string }> = {
  active: { tone: 'success', key: 'projectTools.connected' },
  needs_reauthorization: { tone: 'danger', key: 'projectTools.needsReconnect' },
  revoked: { tone: 'warning', key: 'projectTools.revoked' },
}

/**
 * The accounts a person has connected for project boards, and where they take
 * them away again.
 *
 * This is the connection's home: a source in a project *names* one of these,
 * but the authority is the person's, so it is managed here beside their other
 * connected accounts rather than inside somebody's project.
 */
export const ProjectToolConnections = () => {
  const { t } = useTranslation('settingsConnections')
  const { data: providers = [] } = useBoardSourceProviders()
  const { data: connections = [] } = useBoardSourceConnections()
  const startConnection = useStartConnection()
  const removeConnection = useDeleteConnection()
  const [error, setError] = useState<string | null>(null)
  const [removeTarget, setRemoveTarget] = useState<BoardSourceConnectionRecord | null>(null)

  const mine = connections.filter((connection) => connection.isOwnedByViewer)

  const connect = (provider: BoardSourceConnectionRecord['provider'], reconnect?: string) => {
    setError(null)
    startConnection.mutate(
      { provider, ...(reconnect ? { reauthorizeConnectionId: reconnect } : {}) },
      {
        onError: (cause) =>
          setError(formErrorMessage(cause, t('projectTools.connectError'))),
        onSuccess: ({ authorizeUrl }) => {
          window.open(authorizeUrl, 'nessie-board-source', 'width=620,height=760')
        },
      },
    )
  }

  // Only providers this deployment can actually sign in to. One that is
  // reachable by a pasted key alone gets no button here: the key is pasted
  // where it is aimed, in a project's Settings → Sources, and a button that
  // could only answer "no sign-in app is configured" is a dead end.
  const signInProviders = providers.filter((entry) => entry.methods.includes('oauth'))
  const keyOnly = providers.filter(
    (entry) => !entry.methods.includes('oauth') && entry.apiKeyForm,
  )

  if (providers.length === 0) return null

  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-[color:var(--tx)]">Tickets and code</h2>
          <p className="mt-1 text-sm text-[color:var(--tx2)]">
            {t('projectTools.description')}
          </p>
          {keyOnly.length > 0 ? (
            <p className="mt-1 text-sm text-[color:var(--tx3)]">
              {t('projectTools.keyOnly', {
                providers: keyOnly.map((entry) => PROVIDER_LABEL[entry.provider]).join(', '),
              })}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {signInProviders.map(({ provider }) => (
            <button
              className="admin-button admin-button-compact"
              key={provider}
              onClick={() => connect(provider)}
              type="button"
            >
              {t('projectTools.connect', { provider: PROVIDER_LABEL[provider] })}
            </button>
          ))}
        </div>
      </div>

      <FormError>{error ?? undefined}</FormError>

      {mine.length === 0 ? (
        <EmptyState title="Nothing connected">
          Nothing is syncing yet. Connecting an account here does not change any board on
          its own — a member of a project points it at that project afterwards.
        </EmptyState>
      ) : (
        <div className="grid gap-2">
          {mine.map((connection) => (
            <div className="flex flex-wrap items-center gap-2" key={connection.id}>
              <span className="min-w-0 flex-1 truncate text-sm text-[color:var(--tx)]">
                {PROVIDER_LABEL[connection.provider]} · {connection.externalAccountId}
              </span>
              <Pill size="sm" tone={STATUS[connection.status].tone} uppercase={false}>
                {t(STATUS[connection.status].key)}
              </Pill>
              <button
                className="text-xs text-[color:var(--tx3)] hover:text-[color:var(--tx)]"
                onClick={() => connect(connection.provider, connection.id)}
                type="button"
              >
                {t('projectTools.reconnect')}
              </button>
              <button
                className="text-xs text-[color:var(--tx3)] hover:text-[color:var(--danger-text)]"
                onClick={() => setRemoveTarget(connection)}
                type="button"
              >
                {t('projectTools.remove')}
              </button>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        body={t('projectTools.removeBody')}
        confirmLabel={t('projectTools.remove')}
        destructive
        onCancel={() => setRemoveTarget(null)}
        onConfirm={() => {
          const target = removeTarget
          setRemoveTarget(null)
          if (!target) return
          removeConnection.mutate(target.id, {
            onError: (cause) =>
              setError(formErrorMessage(cause, t('projectTools.removeError'))),
          })
        }}
        open={removeTarget !== null}
        title={t('projectTools.removeTitle', { provider: removeTarget ? PROVIDER_LABEL[removeTarget.provider] : '' })}
      />
    </section>
  )
}
