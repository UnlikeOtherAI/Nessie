import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  PROVIDER_LABEL,
  useBoardSourceConnections,
  useDeleteConnection,
  useStartConnection,
} from '../../../facades/board-sources/hooks'
import { ConfirmDialog } from '../../../components/shared/ConfirmDialog'
import { FormError } from '../../../components/shared/FormActions'

/**
 * A ticket or code account's own controls, on its page: sign in again, or
 * remove it. Removal is refused, naming the projects, while any project still
 * syncs through it — which the page's Used in lists beforehand, so the refusal
 * is never a surprise. A pasted key is replaced where it was pasted, in a
 * project's connected tools, so only a sign-in reconnects from here.
 */
export const TicketsAccountControls = ({
  connectionId,
  onRemoved,
}: {
  connectionId: string
  onRemoved: () => void
}) => {
  const { t } = useTranslation('settingsConnections')
  const connections = useBoardSourceConnections()
  const start = useStartConnection()
  const remove = useDeleteConnection()
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const connection = (connections.data ?? []).find((row) => row.id === connectionId && row.isOwnedByViewer)
  if (!connection) return null
  const name = PROVIDER_LABEL[connection.provider]

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        {connection.authMethod === 'oauth' ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={start.isPending}
            onClick={() => {
              setError(null)
              start.mutate(
                { provider: connection.provider, reauthorizeConnectionId: connection.id },
                {
                  onError: (cause) => setError(cause instanceof Error ? cause.message : t('projectTools.connectError')),
                  onSuccess: ({ authorizeUrl }) => {
                    window.open(authorizeUrl, 'nessie-board-source', 'width=620,height=760')
                  },
                },
              )
            }}
            type="button"
          >
            {t('projectTools.reconnect')}
          </button>
        ) : null}
        <button
          className="admin-button admin-button-danger admin-button-compact"
          onClick={() => setConfirming(true)}
          type="button"
        >
          {t('projectTools.remove')}
        </button>
      </div>
      <FormError>{error}</FormError>
      <ConfirmDialog
        body={t('projectTools.removeBody')}
        confirmLabel={t('projectTools.remove')}
        destructive
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false)
          remove.mutate(connection.id, {
            onError: (cause) => setError(cause instanceof Error ? cause.message : t('projectTools.removeError')),
            onSuccess: onRemoved,
          })
        }}
        open={confirming}
        title={t('projectTools.removeTitle', { provider: name })}
      />
    </div>
  )
}
